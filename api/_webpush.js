const crypto = require('crypto');
const fsHelper = require('./_firestore.js');

function getVapidConfig() {
    const publicKey = String(process.env.VAPID_PUBLIC_KEY || '').trim();
    const privateKey = String(process.env.VAPID_PRIVATE_KEY || '').trim();
    const subject = String(process.env.VAPID_SUBJECT || 'mailto:admin@easythere.dino.icu').trim();
    if (!publicKey || !privateKey) return null;
    return { publicKey, privateKey, subject };
}

function buildVapidAuthorization(endpointUrl, vapid) {
    const parsed = new URL(endpointUrl);
    const audience = `${parsed.protocol}//${parsed.host}`;
    const exp = Math.floor(Date.now() / 1000) + 12 * 3600;

    const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ aud: audience, exp, sub: vapid.subject })).toString('base64url');
    const signingInput = `${header}.${payload}`;

    const pubBuf = Buffer.from(vapid.publicKey, 'base64url');
    if (pubBuf.length !== 65 || pubBuf[0] !== 0x04) {
        throw new Error('Invalid VAPID_PUBLIC_KEY format');
    }

    const privateKeyObj = crypto.createPrivateKey({
        key: {
            kty: 'EC',
            crv: 'P-256',
            x: pubBuf.subarray(1, 33).toString('base64url'),
            y: pubBuf.subarray(33, 65).toString('base64url'),
            d: vapid.privateKey
        },
        format: 'jwk'
    });

    const signature = crypto.sign('sha256', Buffer.from(signingInput), {
        key: privateKeyObj,
        dsaEncoding: 'ieee-p1363'
    }).toString('base64url');

    return `vapid t=${signingInput}.${signature}, k=${vapid.publicKey}`;
}

function encryptWebPushPayload(subscription, payloadText, options) {
    const uaPublic = Buffer.from(String(subscription.keys?.p256dh || ''), 'base64url');
    const authSecret = Buffer.from(String(subscription.keys?.auth || ''), 'base64url');
    if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
        throw new Error('Invalid subscription p256dh key');
    }
    if (authSecret.length !== 16) {
        throw new Error('Invalid subscription auth secret');
    }

    let asPublic;
    let ecdhSecret;
    if (options && options.asPrivateKey && options.asPublicKey) {
        const asEcdh = crypto.createECDH('prime256v1');
        asEcdh.setPrivateKey(options.asPrivateKey);
        asPublic = options.asPublicKey;
        ecdhSecret = asEcdh.computeSecret(uaPublic);
    } else {
        const asEcdh = crypto.createECDH('prime256v1');
        asEcdh.generateKeys();
        asPublic = asEcdh.getPublicKey();
        ecdhSecret = asEcdh.computeSecret(uaPublic);
    }

    const salt = options && options.salt ? options.salt : crypto.randomBytes(16);
    const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));
    const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16));
    const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12));

    const plaintext = Buffer.concat([Buffer.from(String(payloadText || ''), 'utf8'), Buffer.from([0x02])]);
    const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();

    const header = Buffer.alloc(16 + 4 + 1 + 65);
    salt.copy(header, 0);
    header.writeUInt32BE(4096, 16);
    header.writeUInt8(65, 20);
    asPublic.copy(header, 21);

    return Buffer.concat([header, encrypted, tag]);
}

const ALLOWED_PUSH_SUFFIXES = [
    '.googleapis.com',
    '.push.services.mozilla.com',
    '.notify.windows.com',
    '.push.apple.com',
    '.push.samsung.com',
    '.opera.com'
];

const ALLOWED_PUSH_EXACT = new Set([
    'fcm.googleapis.com',
    'android.googleapis.com',
    'updates.push.services.mozilla.com',
    'push.apple.com'
]);

function isSafePushEndpoint(rawUrl) {
    try {
        const u = new URL(String(rawUrl || ''));
        if (u.protocol !== 'https:' || u.username || u.password) return false;
        const host = u.hostname.toLowerCase();
        if (ALLOWED_PUSH_EXACT.has(host)) return true;
        return ALLOWED_PUSH_SUFFIXES.some(suffix => host.endsWith(suffix));
    } catch (e) {
        return false;
    }
}

async function sendWebPush(subscription, payloadObj, vapid) {
    const cfg = vapid || getVapidConfig();
    if (!cfg) {
        return { ok: false, status: 503, expired: false, error: 'VAPID keys not configured' };
    }
    if (!subscription || !isSafePushEndpoint(subscription.endpoint)) {
        return { ok: false, status: 400, expired: true, error: 'Invalid push endpoint' };
    }

    const bodyBuffer = encryptWebPushPayload(subscription, JSON.stringify(payloadObj || {}));
    const authHeader = buildVapidAuthorization(subscription.endpoint, cfg);

    const response = await fetch(subscription.endpoint, {
        method: 'POST',
        headers: {
            'Authorization': authHeader,
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            'TTL': '86400',
            'Urgency': 'high'
        },
        body: bodyBuffer
    });

    const expired = response.status === 404 || response.status === 410;
    return {
        ok: response.ok,
        status: response.status,
        expired
    };
}

async function sendPushToUser(uid, payloadObj, projectId, accessToken) {
    const vapid = getVapidConfig();
    if (!vapid || !uid) return { sent: 0, failed: 0, pruned: 0 };

    const uidEnc = encodeURIComponent(uid);
    const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/push_subscriptions`);
    if (!docs || docs.length === 0) return { sent: 0, failed: 0, pruned: 0 };

    let sent = 0;
    let failed = 0;
    let pruned = 0;

    await Promise.all(docs.map(async doc => {
        const sub = doc.data;
        try {
            const res = await sendWebPush(sub, payloadObj, vapid);
            if (res.ok) {
                sent += 1;
            } else {
                failed += 1;
                if (res.expired) {
                    await fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/push_subscriptions/${encodeURIComponent(doc.docId)}`).catch(() => {});
                    pruned += 1;
                }
            }
        } catch (e) {
            failed += 1;
        }
    }));

    return { sent, failed, pruned };
}

module.exports = {
    getVapidConfig,
    buildVapidAuthorization,
    encryptWebPushPayload,
    isSafePushEndpoint,
    sendWebPush,
    sendPushToUser
};
