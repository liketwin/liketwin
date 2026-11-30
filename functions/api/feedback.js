const maxBodyBytes = 10 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function respond(status, ok = false, code) {
    return Response.json({ ok, code }, {
        status,
        headers: { "Cache-Control": "no-store" },
    });
}

async function readBody(request) {
    if (!request.body || Number(request.headers.get("Content-Length")) > maxBodyBytes) return null;

    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let body = "";

    while (true) {
        const { value, done } = await reader.read();
        if (done) return JSON.parse(body + decoder.decode());

        size += value.byteLength;
        if (size > maxBodyBytes) {
            await reader.cancel();
            return null;
        }
        body += decoder.decode(value, { stream: true });
    }
}

export async function onRequestPost({ request, env }) {
    if (request.headers.get("Origin") !== new URL(request.url).origin) return respond(403);
    if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") {
        return respond(415);
    }

    let data;
    try {
        data = await readBody(request);
    } catch {
        return respond(400);
    }

    const message = typeof data?.message === "string" ? data.message.trim() : "";
    if (!message || message.length > 1500 || typeof data.id !== "string" ||
        !uuid.test(data.id) || data.website !== "") {
        return respond(400);
    }

    const endpoint = env.FEEDBACK_APPS_SCRIPT_URL?.trim();
    const secret = env.FEEDBACK_SHARED_SECRET?.trim();

    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(endpoint ?? "")) {
        return respond(503, false, "feedback_url_config");
    }
    if (!/^[a-f0-9]{64}$/.test(secret ?? "")) {
        return respond(503, false, "feedback_secret_config");
    }

    try {
        const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
        const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret + ":" + ip));
        const bucket = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
        const signal = AbortSignal.timeout(18000);

        let upstream = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ secret, id: data.id, message, bucket }),
            redirect: "manual",
            signal,
        });

        if (upstream.status === 302 || upstream.status === 303) {
            const redirect = new URL(upstream.headers.get("Location"));
            if (redirect.origin !== "https://script.googleusercontent.com" ||
                redirect.pathname !== "/macros/echo" || redirect.username || redirect.password) {
                return respond(502);
            }
            upstream = await fetch(redirect, { redirect: "manual", signal });
        }

        if (!upstream.ok || !upstream.headers.get("Content-Type")?.includes("application/json")) {
            return respond(502);
        }

        const result = await upstream.json();
        if (result?.ok === true && result.id === data.id) return respond(200, true);
        return respond(result?.code === "rate_limited" ? 429 : 502);
    } catch {
        return respond(502);
    }
}
