const crypto = require('node:crypto');

const PROJECT_ID = 'easy-there-7901';
let cachedSaAuth = { token: null, expiresAt: 0, projectId: null };
let cachedCerts = { map: null, expiresAt: 0 };

function getServiceAccountConfig() {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw || typeof raw !== 'string') return null;
    try {
        const trimmed = raw.trim();
        const jsonStr = trimmed.startsWith('{') ? trimmed : Buffer.from(trimmed, 'base64').toString('utf8');
        const parsed = JSON.parse(jsonStr);
        if (!parsed.client_email || !parsed.private_key) return null;
        return parsed;
    } catch (e) {
        return null;
    }
}

async function getAccessToken(sa) {
    const now = Math.floor(Date.now() / 1000);
    if (cachedSaAuth.token && cachedSaAuth.expiresAt - 60 > now && cachedSaAuth.projectId === sa.project_id) {
        return cachedSaAuth.token;
    }

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/datastore',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600
    })).toString('base64url');

    const unsigned = `${header}.${claim}`;
    const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
    const assertion = `${unsigned}.${signature}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`
    });

    if (!res.ok) throw new Error('Failed to authenticate service account');
    const data = await res.json();
    if (!data.access_token) throw new Error('Missing access token');

    cachedSaAuth = {
        token: data.access_token,
        expiresAt: now + (Number(data.expires_in) || 3600),
        projectId: sa.project_id
    };
    return cachedSaAuth.token;
}

async function getFirebasePublicCerts() {
    const now = Date.now();
    if (cachedCerts.map && cachedCerts.expiresAt > now) {
        return cachedCerts.map;
    }
    const res = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
    if (!res.ok) throw new Error('Unable to fetch auth certificates');
    const map = await res.json();
    const cc = res.headers.get('cache-control') || '';
    const match = cc.match(/max-age=(\d+)/i);
    const maxAgeMs = match ? Math.max(60, Number(match[1])) * 1000 : 3600000;
    cachedCerts = { map, expiresAt: now + maxAgeMs };
    return map;
}

async function verifyFirebaseIdToken(authHeader) {
    if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
        return null;
    }
    const jwt = authHeader.slice(7).trim();
    const parts = jwt.split('.');
    if (parts.length !== 3) return null;

    let header;
    let payload;
    try {
        header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
        payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch (e) {
        return null;
    }

    if (!header || header.alg !== 'RS256' || !header.kid) return null;
    if (!payload || payload.aud !== PROJECT_ID || payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) {
        return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    const certs = await getFirebasePublicCerts();
    const certPem = certs[header.kid];
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    const sigBuf = Buffer.from(parts[2], 'base64url');
    const valid = verifier.verify(certPem, sigBuf);
    if (!valid) return null;

    return { uid: payload.sub, email: payload.email || null };
}

function toFirestoreValue(val) {
    if (val === null || val === undefined) return { nullValue: null };
    if (typeof val === 'boolean') return { booleanValue: val };
    if (typeof val === 'number') {
        return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
    }
    if (typeof val === 'string') return { stringValue: val };
    if (Array.isArray(val)) {
        return { arrayValue: { values: val.map(toFirestoreValue) } };
    }
    if (typeof val === 'object') {
        const fields = {};
        for (const [k, v] of Object.entries(val)) {
            if (v !== undefined) fields[k] = toFirestoreValue(v);
        }
        return { mapValue: { fields } };
    }
    return { stringValue: String(val) };
}

function fromFirestoreValue(fsVal) {
    if (!fsVal || typeof fsVal !== 'object') return null;
    if ('nullValue' in fsVal) return null;
    if ('booleanValue' in fsVal) return fsVal.booleanValue;
    if ('integerValue' in fsVal) return Number(fsVal.integerValue);
    if ('doubleValue' in fsVal) return Number(fsVal.doubleValue);
    if ('stringValue' in fsVal) return fsVal.stringValue;
    if ('timestampValue' in fsVal) return fsVal.timestampValue;
    if ('arrayValue' in fsVal) {
        const vals = fsVal.arrayValue && Array.isArray(fsVal.arrayValue.values) ? fsVal.arrayValue.values : [];
        return vals.map(fromFirestoreValue);
    }
    if ('mapValue' in fsVal) {
        const fields = fsVal.mapValue && fsVal.mapValue.fields ? fsVal.mapValue.fields : {};
        const out = {};
        for (const [k, v] of Object.entries(fields)) {
            out[k] = fromFirestoreValue(v);
        }
        return out;
    }
    return null;
}

function decodeDoc(rawDoc) {
    const fields = rawDoc.fields || {};
    const data = {};
    for (const [k, v] of Object.entries(fields)) {
        data[k] = fromFirestoreValue(v);
    }
    const nameParts = String(rawDoc.name || '').split('/');
    return {
        id: data.id || nameParts[nameParts.length - 1],
        docId: nameParts[nameParts.length - 1],
        updateTime: rawDoc.updateTime || null,
        data
    };
}

function docUrl(projectId, docPath) {
    return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${docPath}`;
}

async function getDoc(projectId, accessToken, docPath) {
    const res = await fetch(docUrl(projectId, docPath), {
        headers: { 'Authorization': `Bearer ${accessToken}` }
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('Database read error');
    return decodeDoc(await res.json());
}

async function patchDoc(projectId, accessToken, docPath, fieldMap, preconditionUpdateTime) {
    const fields = {};
    const maskParams = [];
    for (const [k, v] of Object.entries(fieldMap)) {
        fields[k] = toFirestoreValue(v);
        maskParams.push(`updateMask.fieldPaths=${encodeURIComponent(k)}`);
    }
    if (preconditionUpdateTime) {
        maskParams.push(`currentDocument.updateTime=${encodeURIComponent(preconditionUpdateTime)}`);
    }
    const url = `${docUrl(projectId, docPath)}?${maskParams.join('&')}`;
    const res = await fetch(url, {
        method: 'PATCH',
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ fields })
    });
    if (res.status === 409 || res.status === 412) {
        const err = new Error('Concurrent modification conflict');
        err.code = 'CONFLICT';
        throw err;
    }
    if (!res.ok) throw new Error('Database write error');
    return decodeDoc(await res.json());
}

async function deleteDoc(projectId, accessToken, docPath) {
    const res = await fetch(docUrl(projectId, docPath), {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${accessToken}` }
    });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error('Database delete error');
    return true;
}

async function listCollection(projectId, accessToken, collectionPath) {
    const items = [];
    let pageToken = '';
    do {
        const qs = pageToken ? `?pageSize=300&pageToken=${encodeURIComponent(pageToken)}` : '?pageSize=300';
        const res = await fetch(`${docUrl(projectId, collectionPath)}${qs}`, {
            headers: { 'Authorization': `Bearer ${accessToken}` }
        });
        if (res.status === 404) break;
        if (!res.ok) throw new Error('Database list error');
        const body = await res.json();
        if (Array.isArray(body.documents)) {
            body.documents.forEach(d => items.push(decodeDoc(d)));
        }
        pageToken = body.nextPageToken || '';
    } while (pageToken);
    return items;
}

function timingSafeHexEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

async function authenticateMcpToken(rawToken, projectId, accessToken) {
    if (!rawToken || !/^et_mcp_[a-f0-9]{64}$/.test(rawToken)) return null;
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const doc = await getDoc(projectId, accessToken, `mcp_tokens/${tokenHash}`);
    if (!doc || !doc.data || !doc.data.uid || typeof doc.data.uid !== 'string') return null;

    const expectedHash = doc.data.tokenHash || tokenHash;
    if (!timingSafeHexEqual(tokenHash, expectedHash)) return null;

    if (doc.data.expiresAtIso) {
        const expMs = Date.parse(doc.data.expiresAtIso);
        if (Number.isFinite(expMs) && Date.now() > expMs) {
            return { expired: true };
        }
    }

    const scope = doc.data.scope === 'read' ? 'read' : 'write';
    patchDoc(projectId, accessToken, `mcp_tokens/${tokenHash}`, {
        lastUsedAtIso: new Date().toISOString()
    }).catch(() => {});

    return { uid: doc.data.uid, scope, tokenHash, expired: false };
}

function isValidCalendarDate(str) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(str || ''))) return false;
    const [y, m, d] = str.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseTimeRange(startTime, endTime) {
    const parseHm = (str) => {
        const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2})$/);
        if (!m) return null;
        const h = Number(m[1]);
        const min = Number(m[2]);
        if (h < 0 || h > 23 || min < 0 || min > 59) return null;
        return h * 60 + min;
    };
    const fmt = (mins) => {
        const h = Math.floor(mins / 60) % 24;
        const m = mins % 60;
        const suffix = h >= 12 ? 'PM' : 'AM';
        const h12 = h % 12 === 0 ? 12 : h % 12;
        return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
    };

    if (!startTime && !endTime) {
        return { time: 'All Day', startMinutes: null, endMinutes: null };
    }
    const startM = parseHm(startTime);
    if (startM === null) {
        throw new Error('startTime must be valid 24h HH:MM');
    }
    let endM = endTime ? parseHm(endTime) : Math.min(1440, startM + 60);
    if (endM === null) {
        throw new Error('endTime must be valid 24h HH:MM');
    }
    if (endM <= startM) {
        throw new Error('endTime must be after startTime');
    }
    return {
        time: `${fmt(startM)} - ${fmt(endM)}`,
        startMinutes: startM,
        endMinutes: endM
    };
}

function slugifyProjectName(title) {
    return String(title || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9-_]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') || 'project';
}

function getProjectSlug(project) {
    if (project && project.slug) return project.slug;
    return slugifyProjectName(project ? project.title : '');
}

function createUniqueSlug(title, existingProjects) {
    const base = slugifyProjectName(title);
    const taken = new Set();
    (existingProjects || []).forEach(p => {
        taken.add(getProjectSlug(p));
        if (Array.isArray(p.slugHistory)) {
            p.slugHistory.forEach(s => taken.add(s));
        }
    });
    if (!taken.has(base)) return base;
    let index = 2;
    while (taken.has(`${base}-${index}`)) index += 1;
    return `${base}-${index}`;
}

function findProject(projects, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return null;
    return projects.find(p =>
        (p.id && p.id.toLowerCase() === q) ||
        getProjectSlug(p).toLowerCase() === q ||
        (Array.isArray(p.slugHistory) && p.slugHistory.some(s => String(s).toLowerCase() === q)) ||
        (p.title && p.title.trim().toLowerCase() === q)
    ) || null;
}

function makeId(prefix) {
    return `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function sanitizeHttpUrl(url) {
    const s = String(url || '').trim();
    if (!s) return '';
    try {
        const parsed = new URL(s);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            return parsed.toString();
        }
    } catch (e) {}
    return '';
}

async function ensureMigrated(projectId, accessToken, uid) {
    const rootDoc = await getDoc(projectId, accessToken, `users/${encodeURIComponent(uid)}`);
    const rootData = rootDoc ? rootDoc.data : {};
    if (rootData.migratedV2) return rootDoc;

    const uidEnc = encodeURIComponent(uid);
    const writes = [];

    if (Array.isArray(rootData.todos)) {
        for (const item of rootData.todos) {
            const id = item && item.id ? String(item.id) : makeId('todo');
            writes.push(patchDoc(projectId, accessToken, `users/${uidEnc}/todos/${encodeURIComponent(id)}`, {
                id,
                text: String(item?.text || '').trim(),
                completed: Boolean(item?.completed),
                priority: ['low', 'medium', 'high'].includes(item?.priority) ? item.priority : 'medium',
                dueDate: isValidCalendarDate(item?.dueDate) ? item.dueDate : '',
                recurrence: ['none', 'daily', 'weekly', 'monthly'].includes(item?.recurrence) ? item.recurrence : 'none',
                createdAt: item?.createdAt || new Date().toISOString(),
                updatedAt: new Date().toISOString()
            }));
        }
    }

    if (Array.isArray(rootData.projects)) {
        for (const proj of rootData.projects) {
            const id = proj && proj.id ? String(proj.id) : makeId('proj');
            writes.push(patchDoc(projectId, accessToken, `users/${uidEnc}/projects/${encodeURIComponent(id)}`, {
                ...proj,
                id,
                slug: getProjectSlug(proj),
                slugHistory: Array.isArray(proj.slugHistory) ? proj.slugHistory : [],
                status: proj.status || 'active',
                priority: proj.priority || 'medium',
                tags: Array.isArray(proj.tags) ? proj.tags : [],
                links: proj.links && typeof proj.links === 'object' ? proj.links : { repoUrl: '', liveUrl: '', docsUrl: '' },
                notes: typeof proj.notes === 'string' ? proj.notes : '',
                tasks: Array.isArray(proj.tasks) ? proj.tasks : [],
                updatedAt: new Date().toISOString()
            }));
        }
    }

    if (rootData.events && typeof rootData.events === 'object') {
        for (const [dateKey, list] of Object.entries(rootData.events)) {
            if (!Array.isArray(list)) continue;
            for (const ev of list) {
                const id = ev && ev.id ? String(ev.id) : makeId('evt');
                writes.push(patchDoc(projectId, accessToken, `users/${uidEnc}/events/${encodeURIComponent(id)}`, {
                    id,
                    date: dateKey,
                    title: String(ev?.title || 'Event'),
                    time: ev?.time || 'All Day',
                    startMinutes: typeof ev?.startMinutes === 'number' ? ev.startMinutes : null,
                    endMinutes: typeof ev?.endMinutes === 'number' ? ev.endMinutes : null,
                    timezone: ev?.timezone || 'UTC',
                    notes: ev?.notes || '',
                    url: ev?.url || '',
                    recurrence: ['none', 'daily', 'weekly', 'monthly'].includes(ev?.recurrence) ? ev.recurrence : 'none',
                    source: ev?.source || 'manual',
                    updatedAt: new Date().toISOString()
                }));
            }
        }
    }

    if (rootData.aiSettings && Array.isArray(rootData.aiSettings.memories)) {
        for (const mem of rootData.aiSettings.memories) {
            const text = typeof mem === 'string' ? mem : String(mem?.text || '');
            if (!text.trim()) continue;
            const id = typeof mem === 'object' && mem?.id ? String(mem.id) : makeId('mem');
            writes.push(patchDoc(projectId, accessToken, `users/${uidEnc}/memories/${encodeURIComponent(id)}`, {
                id,
                text: text.trim(),
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            }));
        }
    }

    await Promise.all(writes);
    await patchDoc(projectId, accessToken, `users/${uidEnc}`, {
        migratedV2: true,
        updatedAt: new Date().toISOString()
    });
    return await getDoc(projectId, accessToken, `users/${uidEnc}`);
}

module.exports = {
    PROJECT_ID,
    getServiceAccountConfig,
    getAccessToken,
    verifyFirebaseIdToken,
    getDoc,
    patchDoc,
    deleteDoc,
    listCollection,
    authenticateMcpToken,
    isValidCalendarDate,
    parseTimeRange,
    slugifyProjectName,
    getProjectSlug,
    createUniqueSlug,
    findProject,
    makeId,
    sanitizeHttpUrl,
    ensureMigrated
};
