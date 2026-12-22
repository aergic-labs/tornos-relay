import { RelayRoom } from "./relayRoom.js";

export { RelayRoom };

export interface Env {
  RELAY_ROOM: DurableObjectNamespace;
  ASSETS: Fetcher;
  HOST_PUBKEY?: string;
  TORNOS_REBOOTSTRAP?: string;
}

const ASSET_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

function withSecurityHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set("Content-Security-Policy", ASSET_CSP);
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const relayRoute = url.pathname.startsWith("/ws/") || url.pathname.startsWith("/api/");
    if (!relayRoute) return withSecurityHeaders(await env.ASSETS.fetch(request));

    // Single room for all traffic; CF-Connecting-IP drives pair rate limiting.
    const headers = new Headers(request.headers);
    if (!headers.has("CF-Connecting-IP")) {
      const forwarded = headers.get("X-Forwarded-For")?.split(",")[0]?.trim();
      headers.set("CF-Connecting-IP", forwarded || "local");
    }
    const stub = env.RELAY_ROOM.get(env.RELAY_ROOM.idFromName("default"));
    return stub.fetch(new Request(request, { headers }));
  },
} satisfies ExportedHandler<Env>;
