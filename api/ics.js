const fsHelper = require('./_firestore.js');
const { checkRateLimit } = require('./_ratelimit.js');

function escapeIcsText(val) {
    return String(val || '')
        .replace(/\\/g, '\\\\')
        .replace(/\r?\n/g, '\\n')
        .replace(/,/g, '\\,')
        .replace(/;/g, '\\;');
}

function sanitizeIcsIdentifier(val) {
    return String(val || '')
        .replace(/[\r\n\x00-\x1f\x7f]/g, '')
        .replace(/[^a-zA-Z0-9._@-]/g, '')
        .slice(0, 128);
}

function normalizeIanaTimezone(tz) {
    const clean = String(tz || '').replace(/[\r\n\x00-\x1f\x7f]/g, '').trim();
    if (!clean || clean === 'UTC') return '';
    if (!/^[A-Za-z0-9_+\-/]+$/.test(clean) || clean.length > 64) return '';
    try {
        Intl.DateTimeFormat(undefined, { timeZone: clean });
        return clean;
    } catch (e) {
        return '';
    }
}

function formatIcsDateTime(dateStr, minutes) {
    const compactDate = dateStr.replace(/-/g, '');
    if (typeof minutes !== 'number') {
        return { value: compactDate, isDateOnly: true };
    }
    const clamped = Math.max(0, Math.min(1439, minutes));
    const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
    const mm = String(clamped % 60).padStart(2, '0');
    return { value: `${compactDate}T${hh}${mm}00`, isDateOnly: false };
}

function addOneDay(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + 1));
    return dt.toISOString().slice(0, 10);
}

module.exports = async function handler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const authHeader = (req.headers && req.headers.authorization) || '';
    const queryToken = req.query && typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const rawToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : queryToken;
    if (!/^et_mcp_[a-f0-9]{64}$/.test(rawToken)) {
        return res.status(401).send('Unauthorized: valid MCP token required');
    }

    const sa = fsHelper.getServiceAccountConfig();
    if (!sa) {
        return res.status(503).send('Calendar feed requires FIREBASE_SERVICE_ACCOUNT');
    }

    let accessToken;
    try {
        accessToken = await fsHelper.getAccessToken(sa);
    } catch (e) {
        return res.status(503).send('Database authentication unavailable');
    }

    const projectId = sa.project_id || fsHelper.PROJECT_ID;
    const authResult = await fsHelper.authenticateMcpToken(rawToken, projectId, accessToken).catch(() => null);
    if (!authResult || authResult.expired || !authResult.uid) {
        return res.status(401).send('Unauthorized: valid MCP token required');
    }

    const limit = await checkRateLimit(authResult.uid, 'ics', { perMinute: 30, perHour: 240 });
    if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfter));
        return res.status(429).send('Rate limit exceeded');
    }

    await fsHelper.ensureMigrated(projectId, accessToken, authResult.uid);
    const eventDocs = await fsHelper.listCollection(projectId, accessToken, `users/${encodeURIComponent(authResult.uid)}/events`);

    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Easy There//Calendar Feed//EN',
        'CALSCALE:GREGORIAN',
        'X-WR-CALNAME:Easy There Calendar'
    ];

    eventDocs.forEach(doc => {
        const ev = doc.data;
        if (!ev || !fsHelper.isValidCalendarDate(ev.date)) return;
        const start = formatIcsDateTime(ev.date, ev.startMinutes);
        const safeUid = sanitizeIcsIdentifier(ev.id || doc.id) || `evt_${Date.now()}`;
        lines.push('BEGIN:VEVENT');
        lines.push(`UID:${safeUid}@easythere`);
        lines.push(`DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`);
        if (start.isDateOnly) {
            lines.push(`DTSTART;VALUE=DATE:${start.value}`);
            lines.push(`DTEND;VALUE=DATE:${addOneDay(ev.date).replace(/-/g, '')}`);
        } else {
            const safeTz = normalizeIanaTimezone(ev.timezone);
            const tz = safeTz ? `;TZID=${safeTz}` : '';
            lines.push(`DTSTART${tz}:${start.value}`);
            const endMins = typeof ev.endMinutes === 'number' ? ev.endMinutes : Math.min(1439, (ev.startMinutes || 0) + 60);
            const end = formatIcsDateTime(ev.date, endMins);
            lines.push(`DTEND${tz}:${end.value}`);
        }
        lines.push(`SUMMARY:${escapeIcsText(ev.title || 'Event')}`);
        if (ev.notes) lines.push(`DESCRIPTION:${escapeIcsText(ev.notes)}`);
        if (ev.url) lines.push(`URL:${escapeIcsText(ev.url)}`);
        if (ev.recurrence && ['daily', 'weekly', 'monthly', 'yearly'].includes(String(ev.recurrence).toLowerCase())) {
            lines.push(`RRULE:FREQ=${String(ev.recurrence).toUpperCase()}`);
        }
        lines.push('END:VEVENT');
    });

    lines.push('END:VCALENDAR');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    return res.status(200).send(lines.join('\r\n'));
};
