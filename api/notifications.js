const crypto = require('crypto');
const fsHelper = require('./_firestore.js');
const webPush = require('./_webpush.js');
const { checkRateLimit } = require('./_ratelimit.js');
const MAX_PUSH_SUBS_PER_USER = 15;

function timingSafeBearerMatch(authHeader, secret) {
    if (!secret || !authHeader || !authHeader.startsWith('Bearer ')) return false;
    const provided = authHeader.slice(7).trim();
    const bufA = Buffer.from(provided, 'utf8');
    const bufB = Buffer.from(secret, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function getLocalClockForTimezone(tz) {
    const now = new Date();
    let dateStr = now.toISOString().slice(0, 10);
    let minutesOfDay = now.getUTCHours() * 60 + now.getUTCMinutes();
    try {
        const fmt = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz || 'UTC',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        });
        const parts = fmt.formatToParts(now);
        const byType = {};
        parts.forEach(p => { byType[p.type] = p.value; });
        if (byType.year && byType.month && byType.day) {
            dateStr = `${byType.year}-${byType.month}-${byType.day}`;
        }
        const hh = Number(byType.hour);
        const mm = Number(byType.minute);
        if (Number.isFinite(hh) && Number.isFinite(mm)) {
            minutesOfDay = (hh % 24) * 60 + mm;
        }
    } catch (e) {}
    return { dateStr, minutesOfDay };
}

async function runScheduledPushSweep(projectId, accessToken) {
    const users = await fsHelper.listCollection(projectId, accessToken, 'push_users');
    let totalSent = 0;

    for (const userDoc of users) {
        const uid = userDoc.data?.uid || userDoc.docId;
        if (!uid) continue;
        const uidEnc = encodeURIComponent(uid);

        const [subs, eventDocs, todoDocs, projDocs, remDocs, logDoc] = await Promise.all([
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/push_subscriptions`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/events`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/todos`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/projects`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/reminders`),
            fsHelper.getDoc(projectId, accessToken, `users/${uidEnc}/notification_log/cron`)
        ]);

        if (!subs || subs.length === 0) continue;

        const userTz = subs.find(s => s.data?.timezone)?.data.timezone || 'UTC';
        const { dateStr: todayStr, minutesOfDay } = getLocalClockForTimezone(userTz);
        const sentKeys = new Set(Array.isArray(logDoc?.data?.keys) ? logDoc.data.keys : []);
        const payloads = [];

        eventDocs.map(d => d.data).forEach(ev => {
            if (!ev || ev.date !== todayStr || typeof ev.startMinutes !== 'number') return;
            const delta = ev.startMinutes - minutesOfDay;
            if (delta >= -2 && delta <= 20) {
                const key = `evt_${ev.id}_${todayStr}`;
                if (!sentKeys.has(key)) {
                    sentKeys.add(key);
                    payloads.push({
                        title: `Upcoming: ${ev.title}`,
                        body: delta <= 2 ? `Starting now (${ev.time || ''})` : `Starts in ${delta}m (${ev.time || ''})`,
                        url: '/calendar',
                        tag: key,
                        category: 'event'
                    });
                }
            }
        });

        const dueTodos = todoDocs.map(d => d.data).filter(t => !t.completed && t.dueDate && t.dueDate <= todayStr);
        const dueTasks = [];
        projDocs.map(d => d.data).filter(p => (p.status || 'active') !== 'archived').forEach(p => {
            (Array.isArray(p.tasks) ? p.tasks : []).forEach(t => {
                if (!t.completed && t.status !== 'done' && t.dueDate && t.dueDate <= todayStr) {
                    dueTasks.push({ project: p.title, text: t.text });
                }
            });
        });

        if (dueTodos.length > 0 || dueTasks.length > 0) {
            const digestKey = `digest_${todayStr}`;
            if (!sentKeys.has(digestKey)) {
                sentKeys.add(digestKey);
                const total = dueTodos.length + dueTasks.length;
                const firstItem = dueTodos[0] ? dueTodos[0].text : `${dueTasks[0].project}: ${dueTasks[0].text}`;
                payloads.push({
                    title: `${total} Due or Overdue Task${total > 1 ? 's' : ''}`,
                    body: total === 1 ? firstItem : `${firstItem} (+${total - 1} more)`,
                    url: dueTodos.length > 0 ? '/' : '/projects',
                    tag: digestKey,
                    category: 'due'
                });
            }
        }

        const [ty, tm, td] = todayStr.split('-').map(Number);
        const todayUtc = new Date(Date.UTC(ty, tm - 1, td));
        const todayDow = todayUtc.getUTCDay();
        remDocs.map(d => d.data).forEach(rem => {
            if (!rem || rem.enabled === false || rem.lastCompletedDate === todayStr) return;
            const rType = rem.scheduleType || 'daily';
            let matches = false;
            if (rType === 'daily') matches = true;
            else if (rType === 'weekly') matches = Array.isArray(rem.daysOfWeek) && rem.daysOfWeek.map(Number).includes(todayDow);
            else if (rType === 'monthly') matches = Number(rem.dayOfMonth) === td;
            else if (rType === 'dates') matches = Array.isArray(rem.dates) && rem.dates.includes(todayStr);
            if (!matches) return;
            const key = `rem_${rem.id}_${todayStr}`;
            if (!sentKeys.has(key)) {
                sentKeys.add(key);
                payloads.push({
                    title: `Reminder: ${rem.title}`,
                    body: rem.time ? `Scheduled for ${rem.time}` : (rem.notes || 'Scheduled for today'),
                    url: '/tasks',
                    tag: key,
                    category: 'due'
                });
            }
        });

        for (const payload of payloads) {
            const res = await webPush.sendPushToUser(uid, payload, projectId, accessToken);
            totalSent += res.sent;
        }

        if (payloads.length > 0) {
            const recentKeys = Array.from(sentKeys).slice(-120);
            await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/notification_log/cron`, {
                keys: recentKeys,
                updatedAt: new Date().toISOString()
            });
        }
    }

    return { usersChecked: users.length, totalSent };
}

module.exports = async function handler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'GET') {
        const isCronQuery = req.query && req.query.cron === '1';
        if (isCronQuery || (req.headers.authorization && process.env.CRON_SECRET)) {
            if (!timingSafeBearerMatch(req.headers.authorization, process.env.CRON_SECRET)) {
                return res.status(401).json({ error: 'Unauthorized cron request' });
            }
            const limit = await checkRateLimit(authUser.uid, 'notifications', { perMinute: 20, perHour: 120 });
    if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfter));
        return res.status(429).json({ error: 'Rate limit exceeded' });
    }

    const sa = fsHelper.getServiceAccountConfig();
            if (!sa) return res.status(503).json({ error: 'FIREBASE_SERVICE_ACCOUNT not configured' });
            try {
                const accessToken = await fsHelper.getAccessToken(sa);
                const projectId = sa.project_id || fsHelper.PROJECT_ID;
                const summary = await runScheduledPushSweep(projectId, accessToken);
                return res.status(200).json({ ok: true, ...summary });
            } catch (err) {
                return res.status(500).json({ error: 'Push cron failed' });
            }
        }

        const vapid = webPush.getVapidConfig();
        return res.status(200).json({
            configured: Boolean(vapid),
            publicKey: vapid ? vapid.publicKey : ''
        });
    }

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'GET, POST');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const authUser = await fsHelper.verifyFirebaseIdToken(req.headers.authorization).catch(() => null);
    if (!authUser || !authUser.uid) {
        return res.status(401).json({ error: 'Sign in with Google to manage push notifications.' });
    }

    const limit = await checkRateLimit(authUser.uid, 'notifications', { perMinute: 20, perHour: 120 });
    if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfter));
        return res.status(429).json({ error: 'Rate limit exceeded' });
    }

    const sa = fsHelper.getServiceAccountConfig();
    if (!sa) return res.status(503).json({ error: 'Push storage unavailable' });

    let accessToken;
    try {
        accessToken = await fsHelper.getAccessToken(sa);
    } catch (e) {
        return res.status(503).json({ error: 'Database authentication unavailable' });
    }

    const projectId = sa.project_id || fsHelper.PROJECT_ID;
    const uidEnc = encodeURIComponent(authUser.uid);
    const { action, subscription, timezone, platform } = req.body || {};

    if (action === 'subscribe') {
        if (!subscription || !webPush.isSafePushEndpoint(subscription.endpoint)) {
            return res.status(400).json({ error: 'Valid HTTPS push subscription endpoint required' });
        }
        const p256dh = String(subscription.keys?.p256dh || '').trim();
        const authKey = String(subscription.keys?.auth || '').trim();
        if (Buffer.from(p256dh, 'base64url').length !== 65 || Buffer.from(authKey, 'base64url').length !== 16) {
            return res.status(400).json({ error: 'Invalid Web Push key lengths' });
        }

        const subId = crypto.createHash('sha256').update(subscription.endpoint).digest('hex').slice(0, 32);
        const existingSubs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/push_subscriptions`);
        const alreadyExists = existingSubs.some(s => (s.docId || s.id) === subId);
        if (!alreadyExists && existingSubs.length >= MAX_PUSH_SUBS_PER_USER) {
            const sorted = existingSubs.slice().sort((a, b) =>
                String(a.data?.updatedAtIso || '').localeCompare(String(b.data?.updatedAtIso || ''))
            );
            const toEvict = sorted.slice(0, existingSubs.length - MAX_PUSH_SUBS_PER_USER + 1);
            await Promise.all(toEvict.map(s =>
                fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/push_subscriptions/${encodeURIComponent(s.docId || s.id)}`).catch(() => {})
            ));
        }
        await Promise.all([
            fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/push_subscriptions/${subId}`, {
                id: subId,
                uid: authUser.uid,
                endpoint: subscription.endpoint,
                keys: { p256dh, auth: authKey },
                timezone: typeof timezone === 'string' && timezone ? timezone.slice(0, 64) : 'UTC',
                platform: typeof platform === 'string' ? platform.slice(0, 64) : 'Web',
                updatedAtIso: new Date().toISOString()
            }),
            fsHelper.patchDoc(projectId, accessToken, `push_users/${uidEnc}`, {
                uid: authUser.uid,
                updatedAtIso: new Date().toISOString()
            })
        ]);
        return res.status(200).json({ ok: true, id: subId });
    }

    if (action === 'unsubscribe') {
        const endpoint = subscription && typeof subscription.endpoint === 'string' ? subscription.endpoint : '';
        if (endpoint) {
            const subId = crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 32);
            await fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/push_subscriptions/${subId}`);
        }
        const remaining = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/push_subscriptions`);
        if (remaining.length === 0) {
            await fsHelper.deleteDoc(projectId, accessToken, `push_users/${uidEnc}`).catch(() => {});
        }
        return res.status(200).json({ ok: true });
    }

    if (action === 'test') {
        const result = await webPush.sendPushToUser(authUser.uid, {
            title: 'Easy There',
            body: 'Cross-device push notifications are active.',
            url: '/integrations',
            tag: `test_${Date.now()}`,
            category: 'system'
        }, projectId, accessToken);
        return res.status(200).json({ ok: result.sent > 0, ...result });
    }

    return res.status(400).json({ error: 'Unsupported action' });
};
