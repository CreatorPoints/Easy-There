const dns = require('dns').promises;
const net = require('net');

function isPrivateIpv4(ip) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && parts[2] === 2) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && parts[2] === 100) return true;
    if (a === 203 && b === 0 && parts[2] === 113) return true;
    if (a >= 224) return true;
    return false;
}

function isPrivateIpv6(ip) {
    const lower = String(ip || '').toLowerCase().split('%')[0];
    if (!lower || lower === '::' || lower === '::1') return true;
    if (lower.startsWith('::ffff:')) {
        const mapped = lower.slice(7);
        if (net.isIPv4(mapped)) return isPrivateIpv4(mapped);
        const hexParts = mapped.split(':');
        if (hexParts.length === 2 && /^[0-9a-f]{1,4}$/.test(hexParts[0]) && /^[0-9a-f]{1,4}$/.test(hexParts[1])) {
            const hi = parseInt(hexParts[0], 16);
            const lo = parseInt(hexParts[1], 16);
            const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
            return isPrivateIpv4(ipv4);
        }
        return true;
    }
    const first = lower.split(':')[0];
    if (first.startsWith('fc') || first.startsWith('fd')) return true;
    if (first.startsWith('fe8') || first.startsWith('fe9') || first.startsWith('fea') || first.startsWith('feb')) return true;
    if (first.startsWith('ff')) return true;
    return false;
}

function isPublicIp(ip) {
    const family = net.isIP(ip);
    if (family === 4) return !isPrivateIpv4(ip);
    if (family === 6) return !isPrivateIpv6(ip);
    return false;
}

function isBlockedHostname(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return true;
    if (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host === 'metadata.google.internal'
    ) {
        return true;
    }
    if (net.isIP(host)) return !isPublicIp(host);
    if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/.test(host)) return true;
    return false;
}

async function assertSafePublicUrl(rawUrl, options) {
    const allowedProtocols = (options && options.httpsOnly) ? ['https:'] : ['https:', 'http:'];
    let parsed;
    try {
        parsed = new URL(String(rawUrl || ''));
    } catch (e) {
        throw new Error('Invalid URL');
    }
    if (!allowedProtocols.includes(parsed.protocol)) {
        throw new Error('Disallowed URL protocol');
    }
    if (parsed.username || parsed.password) {
        throw new Error('Disallowed URL credentials');
    }
    const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
    if (isBlockedHostname(hostname)) {
        throw new Error('Blocked hostname');
    }
    if (!net.isIP(hostname)) {
        const records = await dns.lookup(hostname, { all: true, verbatim: true });
        if (!Array.isArray(records) || records.length === 0) {
            throw new Error('DNS resolution failed');
        }
        for (const rec of records) {
            if (!isPublicIp(rec.address)) {
                throw new Error('Host resolves to non-public IP');
            }
        }
    }
    return parsed.toString();
}

async function safeFetch(rawUrl, fetchOptions, maxRedirects) {
    const limit = typeof maxRedirects === 'number' ? maxRedirects : 3;
    let currentUrl = await assertSafePublicUrl(rawUrl);
    for (let i = 0; i <= limit; i++) {
        const resp = await fetch(currentUrl, {
            ...(fetchOptions || {}),
            redirect: 'manual'
        });
        if (resp.status >= 300 && resp.status < 400) {
            const loc = resp.headers.get('location');
            if (!loc || i === limit) {
                throw new Error('Too many or invalid redirects');
            }
            const nextUrl = new URL(loc, currentUrl).toString();
            currentUrl = await assertSafePublicUrl(nextUrl);
            continue;
        }
        return resp;
    }
    throw new Error('Redirect limit exceeded');
}

module.exports = {
    isPublicIp,
    isBlockedHostname,
    assertSafePublicUrl,
    safeFetch
};
