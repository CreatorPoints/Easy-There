const crypto = require('node:crypto');
const fsHelper = require('./_firestore.js');
const { checkRateLimit } = require('./_ratelimit.js');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_TTL_MS = 120000;

function generateCode() {
    const bytes = crypto.randomBytes(8);
    let out = '';
    for (let i = 0; i < 8; i++) {
        out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    return out;
}

function hashCode(code) {
    return crypto.createHash('sha256').update(code, 'utf8').digest('hex');
}

function mintFirebaseCustomToken(sa, uid) {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
        iss: sa.client_email,
        sub: sa.client_email,
        aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
        iat: now,
        exp: now + 3600,
        uid: uid
    })).toString('base64url');
    const unsigned = `${header}.${payload}`;
    const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
    return `${unsigned}.${signature}`;
}

module.exports = async function handler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const sa = fsHelper.getServiceAccountConfig();
    if (!sa) {
        return res.status(503).json({ error: 'Desktop link unavailable' });
    }

    let accessToken;
    try {
        accessToken = await fsHelper.getAccessToken(sa);
    } catch (e) {
        return res.status(503).json({ error: 'Database authentication unavailable' });
    }

    const projectId = sa.project_id || fsHelper.PROJECT_ID;
    const { action, code } = req.body || {};

    if (action === 'create') {
        const authUser = await fsHelper.verifyFirebaseIdToken(req.headers.authorization).catch(() => null);
        if (!authUser || !authUser.uid) {
            return res.status(401).json({ error: 'Sign in with Google first.' });
        }

        const limit = await checkRateLimit(authUser.uid, 'desktop_link_create', { perMinute: 10, perHour: 40 });
        if (!limit.allowed) {
            res.setHeader('Retry-After', String(limit.retryAfter));
            return res.status(429).json({ error: 'Rate limit exceeded' });
        }

        const plainCode = generateCode();
        const codeHash = hashCode(plainCode);
        const now = Date.now();
        await fsHelper.patchDoc(projectId, accessToken, `desktop_link_codes/${codeHash}`, {
            uid: authUser.uid,
            expiresAtMs: now + CODE_TTL_MS,
            createdAtIso: new Date(now).toISOString()
        });

        return res.status(200).json({
            code: plainCode,
            expiresInSeconds: Math.floor(CODE_TTL_MS / 1000)
        });
    }

    if (action === 'exchange') {
        const cleanCode = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!/^[A-HJ-NP-Z2-9]{8}$/.test(cleanCode)) {
            return res.status(400).json({ error: 'Invalid link code format.' });
        }

        const ipRaw = String((req.headers['x-forwarded-for'] || '').split(',')[0] || 'unknown').trim();
        const ipHash = hashCode(ipRaw).slice(0, 16);
        const limit = await checkRateLimit(`ip_${ipHash}`, 'desktop_link_exchange', { perMinute: 10, perHour: 40 });
        if (!limit.allowed) {
            res.setHeader('Retry-After', String(limit.retryAfter));
            return res.status(429).json({ error: 'Too many attempts. Wait a minute.' });
        }

        const codeHash = hashCode(cleanCode);
        const docPath = `desktop_link_codes/${codeHash}`;
        const doc = await fsHelper.getDoc(projectId, accessToken, docPath);
        if (!doc || !doc.data || !doc.data.uid) {
            return res.status(401).json({ error: 'Link code not found or already used.' });
        }

        if (Date.now() > Number(doc.data.expiresAtMs || 0)) {
            await fsHelper.deleteDoc(projectId, accessToken, docPath).catch(() => {});
            return res.status(401).json({ error: 'Link code expired. Generate a new one.' });
        }

        const deleted = await fsHelper.deleteDoc(projectId, accessToken, docPath).catch(() => false);
        if (!deleted) {
            return res.status(401).json({ error: 'Link code already used.' });
        }

        const customToken = mintFirebaseCustomToken(sa, String(doc.data.uid));
        return res.status(200).json({ customToken });
    }

    return res.status(400).json({ error: 'Unsupported action' });
};
