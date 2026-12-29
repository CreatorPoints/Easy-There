const fsHelper = require('./_firestore.js');

const fallbackBuckets = new Map();

function evaluateTimestamps(timestamps, now, perMinute, perHour) {
    const recentHour = timestamps.filter(ts => Number.isFinite(ts) && now - ts < 3600000);
    const recentMinute = recentHour.filter(ts => now - ts < 60000);
    if (recentMinute.length >= perMinute) {
        return { allowed: false, retryAfter: 60, recentHour };
    }
    if (recentHour.length >= perHour) {
        return { allowed: false, retryAfter: 300, recentHour };
    }
    recentHour.push(now);
    return { allowed: true, retryAfter: 0, recentHour };
}

async function checkRateLimit(uid, bucketName, options) {
    const perMinute = (options && options.perMinute) || 25;
    const perHour = (options && options.perHour) || 200;
    const now = Date.now();
    const safeBucket = String(bucketName || 'default').replace(/[^a-z0-9_-]/gi, '_').slice(0, 32);
    const sa = fsHelper.getServiceAccountConfig();

    if (sa && uid) {
        const projectId = sa.project_id || fsHelper.PROJECT_ID;
        const docPath = `users/${encodeURIComponent(uid)}/rate_limits/${safeBucket}`;
        let accessToken = null;
        try {
            accessToken = await fsHelper.getAccessToken(sa);
        } catch (e) {}

        if (accessToken) {
            for (let attempt = 0; attempt < 3; attempt++) {
                try {
                    const existing = await fsHelper.getDoc(projectId, accessToken, docPath);
                    const prevList = existing && existing.data && Array.isArray(existing.data.timestamps)
                        ? existing.data.timestamps
                        : [];
                    const verdict = evaluateTimestamps(prevList, now, perMinute, perHour);
                    if (!verdict.allowed) {
                        return { allowed: false, retryAfter: verdict.retryAfter };
                    }
                    await fsHelper.patchDoc(
                        projectId,
                        accessToken,
                        docPath,
                        { timestamps: verdict.recentHour, updatedAt: new Date(now).toISOString() },
                        existing ? existing.updateTime : undefined
                    );
                    return { allowed: true, retryAfter: 0 };
                } catch (err) {
                    const msg = String(err && err.message ? err.message : '');
                    const isConflict = msg.includes('409') || msg.includes('412') || msg.includes('FAILED_PRECONDITION') || msg.includes('ABORTED');
                    if (isConflict && attempt < 2) continue;
                    break;
                }
            }
        }
    }

    const memKey = `${uid || 'anon'}:${safeBucket}`;
    const prev = fallbackBuckets.get(memKey) || [];
    const fallbackVerdict = evaluateTimestamps(prev, now, perMinute, perHour);
    fallbackBuckets.set(memKey, fallbackVerdict.recentHour);
    return { allowed: fallbackVerdict.allowed, retryAfter: fallbackVerdict.retryAfter };
}

module.exports = {
    checkRateLimit
};
