import { RelayRoom } from "./relayRoom.js";

export { RelayRoom };

export interface Env {
  RELAY_ROOM: DurableObjectNamespace;
  ASSETS: Fetcher;
  HOST_PUBKEY?: string;
  TORNOS_REBOOTSTRAP?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const relayRoute = url.pathname.startsWith("/ws/") || url.pathname.startsWith("/api/");
    if (!relayRoute) return env.ASSETS.fetch(request);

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
