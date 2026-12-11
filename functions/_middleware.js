// Generate a fresh nonce only for the two payment pages.
const POLICY = "default-src 'self'; script-src 'self' 'sha256-n8SeBQJ44hfg74TlDOKj4U2ORkgMfIj5ms8CC25yEBk=' https://*.paypal.com https://*.paypalobjects.com https://telegram.org https://oauth.telegram.org https://www.googletagmanager.com https://static.cloudflareinsights.com; script-src-attr 'none'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com; img-src 'self' https://*.paypalobjects.com data: blob: https://www.google-analytics.com https://www.googletagmanager.com; connect-src 'self' https://*.paypal.com https://*.paypalobjects.com https://api.liketwin.com https://telegram.org https://oauth.telegram.org https://www.google-analytics.com https://region1.google-analytics.com https://www.googletagmanager.com https://cloudflareinsights.com; media-src 'self' blob: https://api.liketwin.com; frame-src https://*.paypal.com https://*.paypalobjects.com https://oauth.telegram.org https://telegram.org; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests";
const PAGES = new Set(["/pricing", "/pricing.html", "/pricing_ended", "/pricing_ended.html"]);
export async function onRequest(context) {
    const request = context.request;
    if (!PAGES.has(new URL(request.url).pathname) || !["GET", "HEAD"].includes(request.method)) return context.next();
    const requestHeaders = new Headers(request.headers);
    requestHeaders.delete("If-None-Match");
    requestHeaders.delete("If-Modified-Since");
    const response = await context.next(new Request(request, {headers: requestHeaders}));
    if (response.status !== 200 || !(response.headers.get("Content-Type") || "").includes("text/html")) return response;
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))));
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", POLICY.replace("script-src 'self'", "script-src 'self' 'nonce-" + nonce + "'"));
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Frame-Options", "DENY");
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    headers.set("Permissions-Policy", "microphone=(self), camera=(), geolocation=()");
    headers.set("Strict-Transport-Security", "max-age=31536000");
    headers.set("Cache-Control", "private, no-store");
    headers.delete("ETag");
    headers.delete("Last-Modified");
    headers.delete("Content-Length");
    const secured = new Response(response.body, {status: response.status, statusText: response.statusText, headers});
    if (request.method === "HEAD") return secured;
    const handler = {element(element) { element.setAttribute("nonce", nonce); }};
    return new HTMLRewriter()
        .on('script[src="pricing-2.js"], script[src^="pricing-2.js?"]', handler)
        .on('script[src="pricing_ended-2.js"], script[src^="pricing_ended-2.js?"]', handler)
        .transform(secured);
}
