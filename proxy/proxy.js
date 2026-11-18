/**
 * Cloudflare Worker CORS Proxy for Apple iCloud CalDAV / CardDAV.
 *
 * Matches appleTools.js URL format:
 *   `${proxyUrl}/${targetUrl}`  (e.g. https://your-worker.workers.dev/https://caldav.icloud.com/)
 * Also supports `?url=<encodedTargetUrl>`.
 *
 * Quick deploy:
 *   1. cd proxy
 *   2. npx wrangler init --yes (or add a wrangler.toml with main = "proxy.js")
 *   3. Review wrangler.toml and its ALLOWED_ORIGIN. (Optional: set `ALLOWED_ORIGIN` env var (e.g. "https://taskimatic.com") to restrict CORS.)
 *   4. npx wrangler deploy
 */

const ALLOWED_HOST_RE = /^(caldav|contacts)\.icloud\.com$|^p\d+-(caldav|contacts)\.icloud\.com$/;

const ALLOW_METHODS = [
    'GET',
    'HEAD',
    'POST',
    'PUT',
    'DELETE',
    'OPTIONS',
    'PROPFIND',
    'PROPPATCH',
    'REPORT',
    'MKCOL',
    'MKCALENDAR'
].join(', ');

const ALLOW_HEADERS = [
    'Authorization',
    'Content-Type',
    'Depth',
    'Prefer',
    'If-Match',
    'If-None-Match'
].join(', ');

const EXPOSE_HEADERS = ['ETag', 'Location', 'DAV', 'Content-Type'].join(', ');

function buildCorsHeaders(request, env) {
    const requestOrigin = request.headers.get('Origin') || '*';
    const allowOrigin = env?.ALLOWED_ORIGIN || requestOrigin;
    return {
        'Access-Control-Allow-Origin': allowOrigin,
        'Access-Control-Allow-Methods': ALLOW_METHODS,
        'Access-Control-Allow-Headers': ALLOW_HEADERS,
        'Access-Control-Expose-Headers': EXPOSE_HEADERS,
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin'
    };
}

function extractTargetUrl(request) {
    const reqUrl = new URL(request.url);
    const queryTarget = reqUrl.searchParams.get('url');
    if (queryTarget) return queryTarget;

    // Preserve exact `${proxyUrl}/${targetUrl}` after the worker origin
    const rawPath = request.url.slice(reqUrl.origin.length + 1);
    if (!rawPath) return null;

    // Normalize single-slash collapse (e.g. "https:/caldav.icloud.com/..." -> "https://caldav.icloud.com/...")
    return rawPath.replace(/^(https?:)\/([^/])/, '$1//$2');
}

export default {
    async fetch(request, env) {
        const corsHeaders = buildCorsHeaders(request, env);

        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: corsHeaders });
        }

        if (env?.ALLOWED_ORIGIN) {
            const origin = request.headers.get('Origin');
            if (origin && origin !== env.ALLOWED_ORIGIN) {
                return new Response('Forbidden origin', { status: 403, headers: corsHeaders });
            }
        }

        const rawTarget = extractTargetUrl(request);
        if (!rawTarget) {
            return new Response('Missing target URL. Use /<targetUrl> or ?url=<targetUrl>.', {
                status: 400,
                headers: corsHeaders
            });
        }

        let targetUrl;
        try {
            targetUrl = new URL(rawTarget);
        } catch {
            return new Response('Invalid target URL.', { status: 400, headers: corsHeaders });
        }

        if (targetUrl.protocol !== 'https:' || !ALLOWED_HOST_RE.test(targetUrl.hostname)) {
            return new Response('Target host is not an allowed iCloud CalDAV/CardDAV host.', {
                status: 403,
                headers: corsHeaders
            });
        }

        const forwardHeaders = new Headers();
        for (const [key, value] of request.headers.entries()) {
            const lower = key.toLowerCase();
            if (
                lower === 'host' ||
                lower === 'origin' ||
                lower === 'referer' ||
                lower === 'cookie' ||
                lower.startsWith('cf-') ||
                lower.startsWith('x-forwarded-')
            ) {
                continue;
            }
            forwardHeaders.set(key, value);
        }

        const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
        const upstream = await fetch(targetUrl.toString(), {
            method: request.method,
            headers: forwardHeaders,
            body: hasBody ? request.body : undefined,
            redirect: 'follow'
        });

        const responseHeaders = new Headers(upstream.headers);
        for (const [key, value] of Object.entries(corsHeaders)) {
            responseHeaders.set(key, value);
        }

        return new Response(upstream.body, {
            status: upstream.status,
            statusText: upstream.statusText,
            headers: responseHeaders
        });
    }
};
