import { DurableObject } from "cloudflare:workers";
import {
  constantTimeEqual,
  parseCookie,
  parseHybridPublicKey,
  randomHex,
  randomToken,
  sha256Hex,
  signSessionCookie,
  verifyHybridSignature,
  verifySessionCookie,
} from "./auth.js";
import type { Env } from "./index.js";

const SESSION_COOKIE = "tornos_session";
const SESSION_MAX_AGE_S = 604800;
const PAIR_CODE_TTL_MS = 120_000;
const BOOTSTRAP_CODE_TTL_MS = 5 * 60_000;
const MAX_PAIR_FAILS = 5;
const PAIR_LOCK_MS = 5 * 60_000;
const PROTOCOL_VERSION = 1;

type HostAttachment = { role: "host"; authed: true; workspaceId: string; workspaceName: string };
type PendingAttachment = { role: "host-pending"; authed: false; nonce: string };
type ClientAttachment = { role: "client"; authed: true };
type ClosedAttachment = { role: "closed"; authed: false };
type Attachment = HostAttachment | PendingAttachment | ClientAttachment | ClosedAttachment;

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export class RelayRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS pair_codes (code_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, fails INTEGER NOT NULL, locked_until INTEGER NOT NULL)");
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    switch (url.pathname) {
      case "/ws/host":
        return this.handleHostSocket(request);
      case "/ws/client":
        return this.handleClientSocket(request);
      case "/api/pair":
        return this.handlePair(request);
      case "/api/bootstrap":
        return this.handleBootstrap(request);
      case "/api/status":
        return this.handleStatus(request);
      case "/api/logout":
        return this.handleLogout(request);
      default:
        return new Response("Not found", { status: 404 });
    }
  }

  // --- socket helpers ---

  private attachment(ws: WebSocket): Attachment | null {
    const raw = ws.deserializeAttachment() as Attachment | null | undefined;
    return raw ?? null;
  }

  private hostSockets(): Array<{ ws: WebSocket; info: HostAttachment }> {
    const out: Array<{ ws: WebSocket; info: HostAttachment }> = [];
    for (const ws of this.ctx.getWebSockets()) {
      const a = this.attachment(ws);
      if (a && a.role === "host" && a.authed) out.push({ ws, info: a });
    }
    return out;
  }

  private clientSockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => this.attachment(ws)?.role === "client");
  }

  private broadcastToClients(payload: string): void {
    for (const client of this.clientSockets()) {
      try {
        client.send(payload);
      } catch {
        // socket already closing
      }
    }
  }

  private sendToHosts(payload: string): void {
    for (const host of this.hostSockets()) {
      try {
        host.ws.send(payload);
      } catch {
        // socket already closing
      }
    }
  }

  // --- storage helpers ---

  private kvGet(k: string): string | null {
    const rows = this.ctx.storage.sql.exec("SELECT v FROM kv WHERE k = ?", k).toArray();
    const val = rows[0]?.v;
    return typeof val === "string" && val.length > 0 ? val : null;
  }

  private kvSet(k: string, v: string): void {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)", k, v);
  }

  private kvDelete(k: string): void {
    this.ctx.storage.sql.exec("DELETE FROM kv WHERE k = ?", k);
  }

  /**
   * Resolves the authorized host Ed25519 public key.
   * When Cloudflare deploys a new `vars.HOST_PUBKEY`, it updates stored state;
   * in-band `rotateHostKey` updates `host_pubkey` without changing `env_pubkey_seen`.
   */
  private authorizedHostPubkey(): string | null {
    const envPub = typeof this.env.HOST_PUBKEY === "string" ? this.env.HOST_PUBKEY.trim() : "";
    if (envPub) {
      const seen = this.kvGet("env_pubkey_seen");
      if (seen !== envPub) {
        this.kvSet("host_pubkey", envPub);
        this.kvSet("env_pubkey_seen", envPub);
      }
    }
    return this.kvGet("host_pubkey");
  }

  /** Ensures a 5-minute single-use bootstrap code exists and prints it to server stdout. */
  private async ensureBootstrapCode(): Promise<void> {
    const now = Date.now();
    const existingExp = Number(this.kvGet("bootstrap_expires") || "0");
    if (this.kvGet("bootstrap_hash") && existingExp > now) return;
    const code = randomToken(24);
    const hash = await sha256Hex(code);
    this.kvSet("bootstrap_hash", hash);
    this.kvSet("bootstrap_expires", String(now + BOOTSTRAP_CODE_TTL_MS));
    console.log(
      `[tornos-relay] First-time host setup (expires in 5m). Paste this bootstrap code into Tornos -> Tools -> Remote Control -> Self-hosted:\n[tornos-relay] Bootstrap code: ${code}`,
    );
  }

  private revokeAllClients(): void {
    this.kvSet("cookie_key", randomHex(32));
    for (const client of this.clientSockets()) {
      try {
        client.serializeAttachment({ role: "closed", authed: false } satisfies ClosedAttachment);
        client.close(4002, "Revoked");
      } catch {
        // already gone
      }
    }
  }

  // Session HMAC key; lazily created, rotated on revokePhones / rotateHostKey.
  private cookieKey(): string {
    const existing = this.kvGet("cookie_key");
    if (existing) return existing;
    const key = randomHex(32);
    this.kvSet("cookie_key", key);
    return key;
  }

  private async isAuthedCookie(cookie: string | null): Promise<boolean> {
    if (!cookie) return false;
    return verifySessionCookie(this.cookieKey(), cookie);
  }

  // --- HTTP routes ---

  private handleHostSocket(request: Request): Response {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    const nonce = randomToken(24);
    // Tags are immutable after accept, so role and challenge nonce live in the attachment.
    this.ctx.acceptWebSocket(server, ["host-pending"]);
    server.serializeAttachment({ role: "host-pending", authed: false, nonce } satisfies PendingAttachment);
    server.send(JSON.stringify({ type: "challenge", nonce }));
    return new Response(null, { status: 101, webSocket: client });
  }

  private async handleClientSocket(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const cookie = parseCookie(request.headers.get("Cookie"), SESSION_COOKIE);
    if (!(await this.isAuthedCookie(cookie))) return new Response("Unauthorized", { status: 401 });
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server, ["client"]);
    server.serializeAttachment({ role: "client", authed: true } satisfies ClientAttachment);
    const host = this.hostSockets()[0];
    server.send(
      JSON.stringify({
        type: "hostStatus",
        online: Boolean(host),
        ...(host ? { workspaceName: host.info.workspaceName } : {}),
      }),
    );
    this.sendToHosts(JSON.stringify({ type: "clientsCount", count: this.clientSockets().length }));
    return new Response(null, { status: 101, webSocket: client });
  }

  private async handlePair(request: Request): Promise<Response> {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const limitKey = `pair:${ip}`;
    const now = Date.now();
    const limitRow = this.ctx.storage.sql.exec("SELECT fails, locked_until FROM rate_limits WHERE key = ?", limitKey).toArray()[0];
    const lockedUntil = typeof limitRow?.locked_until === "number" ? limitRow.locked_until : 0;
    if (lockedUntil > now) {
      return json({ ok: false, error: "Too many attempts" }, 429, {
        "Retry-After": String(Math.ceil((lockedUntil - now) / 1000)),
      });
    }

    let payload: Record<string, unknown> | null = null;
    try {
      payload = parseJson(await request.text());
    } catch {
      payload = null;
    }
    const code = typeof payload?.code === "string" ? payload.code.trim() : "";
    const ok = code.length > 0 && (await this.consumePairCode(code));
    if (!ok) return this.recordPairFailure(limitKey, "Invalid or expired pairing code");

    this.ctx.storage.sql.exec("DELETE FROM rate_limits WHERE key = ?", limitKey);
    const expiresAt = Date.now() + SESSION_MAX_AGE_S * 1000;
    const cookieValue = await signSessionCookie(this.cookieKey(), expiresAt);
    return json({ ok: true }, 200, {
      "Set-Cookie": `${SESSION_COOKIE}=${cookieValue}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_MAX_AGE_S}`,
    });
  }

  private async handleBootstrap(request: Request): Promise<Response> {
    const allowRebootstrap = this.env.TORNOS_REBOOTSTRAP === "1";
    const alreadyPaired = Boolean(this.authorizedHostPubkey()) && !allowRebootstrap;

    if (request.method === "GET") {
      if (alreadyPaired) return json({ needsBootstrap: false });
      await this.ensureBootstrapCode();
      return json({ needsBootstrap: true });
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    if (alreadyPaired) {
      return json({ ok: false, error: "Relay is already paired to a host." }, 409);
    }

    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const limitKey = `bootstrap:${ip}`;
    const now = Date.now();
    const limitRow = this.ctx.storage.sql.exec("SELECT fails, locked_until FROM rate_limits WHERE key = ?", limitKey).toArray()[0];
    const lockedUntil = typeof limitRow?.locked_until === "number" ? limitRow.locked_until : 0;
    if (lockedUntil > now) {
      return json({ ok: false, error: "Too many attempts" }, 429, {
        "Retry-After": String(Math.ceil((lockedUntil - now) / 1000)),
      });
    }

    const payload = parseJson(await request.text().catch(() => ""));
    const code = typeof payload?.code === "string" ? payload.code.trim() : "";
    const pubkey = typeof payload?.pubkey === "string" ? payload.pubkey.trim() : "";
    if (!code || !pubkey || !(await parseHybridPublicKey(pubkey))) {
      return this.recordPairFailure(limitKey, "Invalid bootstrap code or host key");
    }

    const expectedHash = this.kvGet("bootstrap_hash");
    const expiresAt = Number(this.kvGet("bootstrap_expires") || "0");
    if (!expectedHash || expiresAt <= now) {
      this.kvDelete("bootstrap_hash");
      this.kvDelete("bootstrap_expires");
      return this.recordPairFailure(limitKey, "Bootstrap code expired. Check server logs for a fresh code.");
    }
    const providedHash = await sha256Hex(code);
    if (!(await constantTimeEqual(providedHash, expectedHash))) {
      return this.recordPairFailure(limitKey, "Invalid bootstrap code");
    }

    // Single-use: consume bootstrap code and bind the host public key.
    this.kvDelete("bootstrap_hash");
    this.kvDelete("bootstrap_expires");
    this.kvSet("host_pubkey", pubkey);
    this.ctx.storage.sql.exec("DELETE FROM rate_limits WHERE key = ?", limitKey);
    return json({ ok: true });
  }

  private async consumePairCode(code: string): Promise<boolean> {
    const hash = await sha256Hex(code);
    const now = Date.now();
    const row = this.ctx.storage.sql.exec("SELECT expires_at FROM pair_codes WHERE code_hash = ?", hash).toArray()[0];
    const expiresAt = typeof row?.expires_at === "number" ? row.expires_at : 0;
    // Single-use: delete even when expired.
    this.ctx.storage.sql.exec("DELETE FROM pair_codes WHERE code_hash = ?", hash);
    return expiresAt > now;
  }

  private recordPairFailure(limitKey: string, error: string): Response {
    const row = this.ctx.storage.sql.exec("SELECT fails FROM rate_limits WHERE key = ?", limitKey).toArray()[0];
    const prev = typeof row?.fails === "number" ? row.fails : 0;
    const fails = prev + 1;
    const lock = fails >= MAX_PAIR_FAILS;
    const lockedUntil = lock ? Date.now() + PAIR_LOCK_MS : 0;
    const storedFails = lock ? 0 : fails;
    this.ctx.storage.sql.exec(
      "INSERT INTO rate_limits (key, fails, locked_until) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until",
      limitKey,
      storedFails,
      lockedUntil,
    );
    return json({ ok: false, error }, lock ? 429 : 401);
  }

  private async handleStatus(request: Request): Promise<Response> {
    const needsBootstrap = !this.authorizedHostPubkey();
    if (needsBootstrap) await this.ensureBootstrapCode();
    const cookie = parseCookie(request.headers.get("Cookie"), SESSION_COOKIE);
    const authenticated = await this.isAuthedCookie(cookie);
    const host = this.hostSockets()[0];
    if (!authenticated) {
      return json({ authenticated: false, hostOnline: Boolean(host), needsBootstrap });
    }
    return json({
      authenticated: true,
      hostOnline: Boolean(host),
      needsBootstrap,
      ...(host ? { workspaceName: host.info.workspaceName } : {}),
    });
  }

  private handleLogout(request: Request): Response {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    return json({ ok: true }, 200, {
      "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`,
    });
  }

  // --- WebSocket handlers (hibernation API) ---

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const text = typeof message === "string" ? message : new TextDecoder().decode(message);
    const attachment = this.attachment(ws);
    if (!attachment) {
      ws.close(1011, "Missing attachment");
      return;
    }
    if (attachment.role === "host-pending") {
      await this.handleHostAuth(ws, attachment.nonce, text);
      return;
    }
    if (attachment.role === "host") {
      await this.handleHostMessage(ws, text);
      return;
    }
    if (attachment.role === "client") this.handleClientMessage(ws, text);
  }

  private async handleHostAuth(ws: WebSocket, nonce: string, text: string): Promise<void> {
    const msg = parseJson(text);
    if (!msg || msg.type !== "auth" || msg.role !== "host") {
      ws.send(JSON.stringify({ type: "authError", error: "Invalid auth frame" }));
      ws.close(1008, "Invalid auth frame");
      return;
    }
    const pubkey = typeof msg.pubkey === "string" ? msg.pubkey.trim() : "";
    const signature = typeof msg.signature === "string" ? msg.signature.trim() : "";
    const workspaceId = typeof msg.workspaceId === "string" ? msg.workspaceId : "";
    const workspaceName = typeof msg.workspaceName === "string" ? msg.workspaceName : "Workspace";
    const expected = this.authorizedHostPubkey();
    if (!expected) {
      ws.send(JSON.stringify({ type: "authError", error: "Relay is not paired to a host yet" }));
      ws.close(1008, "Relay not bootstrapped");
      return;
    }
    const keyMatches = pubkey.length > 0 && (await constantTimeEqual(pubkey, expected));
    const sigOk =
      keyMatches &&
      signature.length > 0 &&
      (await verifyHybridSignature(expected, `tornos-host-auth:v2:${nonce}:${workspaceId}`, signature));
    if (!sigOk) {
      ws.send(JSON.stringify({ type: "authError", error: "Invalid host key" }));
      ws.close(1008, "Invalid host key");
      return;
    }
    const takeover = msg.takeover === true;
    const existing = this.hostSockets().filter((h) => h.ws !== ws);
    const conflict = existing.find((h) => h.info.workspaceId !== workspaceId && !takeover);
    if (conflict) {
      ws.send(JSON.stringify({ type: "hostConflict", workspaceName: conflict.info.workspaceName }));
      ws.close(1008, "Another workspace is connected");
      return;
    }
    // Mark old hosts closed before closing so their close handler does not clobber the new status.
    for (const h of existing) {
      try {
        h.ws.serializeAttachment({ role: "closed", authed: false } satisfies ClosedAttachment);
        h.ws.close(4001, "Taken over by another window");
      } catch {
        // already gone
      }
    }
    ws.serializeAttachment({ role: "host", authed: true, workspaceId, workspaceName } satisfies HostAttachment);
    ws.send(
      JSON.stringify({
        type: "authOk",
        protocolVersion: PROTOCOL_VERSION,
        connectedClients: this.clientSockets().length,
      }),
    );
    this.broadcastToClients(JSON.stringify({ type: "hostStatus", online: true, workspaceName }));
  }

  private async handleHostMessage(ws: WebSocket, text: string): Promise<void> {
    const msg = parseJson(text);
    if (!msg) return;
    if (msg.type === "createPairCode" || msg.type === "requestPairCode") {
      const code = randomToken(24);
      const hash = await sha256Hex(code);
      const now = Date.now();
      const expiresAt = now + PAIR_CODE_TTL_MS;
      this.ctx.storage.sql.exec("DELETE FROM pair_codes WHERE expires_at <= ?", now);
      this.ctx.storage.sql.exec("INSERT INTO pair_codes (code_hash, expires_at) VALUES (?, ?)", hash, expiresAt);
      ws.send(JSON.stringify({ type: "pairCode", reqId: msg.reqId, code, expiresAt }));
      return;
    }
    if (msg.type === "revokePhones") {
      this.revokeAllClients();
      ws.send(JSON.stringify({ type: "revoked", reqId: msg.reqId }));
      ws.send(JSON.stringify({ type: "clientsCount", count: 0 }));
      return;
    }
    if (msg.type === "rotateHostKey") {
      const nextPub = typeof msg.newPubkey === "string" ? msg.newPubkey.trim() : "";
      if (!nextPub || !(await parseHybridPublicKey(nextPub))) {
        ws.send(JSON.stringify({ type: "hostKeyRotateError", reqId: msg.reqId, error: "Invalid public key" }));
        return;
      }
      this.kvSet("host_pubkey", nextPub);
      this.revokeAllClients();
      ws.send(JSON.stringify({ type: "hostKeyRotated", reqId: msg.reqId }));
      ws.send(JSON.stringify({ type: "clientsCount", count: 0 }));
      return;
    }
    if (msg.type === "event" || msg.type === "snapshot" || msg.type === "replay") {
      this.broadcastToClients(text);
    }
  }

  private handleClientMessage(ws: WebSocket, text: string): void {
    const frame = parseJson(text);
    if (!frame) return;
    const host = this.hostSockets()[0];
    if (!host) {
      ws.send(JSON.stringify({ type: "hostStatus", online: false }));
      return;
    }
    host.ws.send(JSON.stringify({ type: "up", frame }));
  }

  webSocketClose(ws: WebSocket, code: number, reason: string): void {
    this.handleSocketGone(ws);
    try {
      ws.close(code === 1005 ? 1000 : code, reason);
    } catch {
      // handshake already complete
    }
  }

  webSocketError(ws: WebSocket): void {
    this.handleSocketGone(ws);
  }

  private handleSocketGone(ws: WebSocket): void {
    const attachment = this.attachment(ws);
    if (!attachment) return;
    if (attachment.role === "host") {
      const others = this.hostSockets().filter((h) => h.ws !== ws);
      if (others.length === 0) this.broadcastToClients(JSON.stringify({ type: "hostStatus", online: false }));
      return;
    }
    if (attachment.role === "client") {
      const count = this.clientSockets().filter((c) => c !== ws).length;
      this.sendToHosts(JSON.stringify({ type: "clientsCount", count }));
    }
  }
}
