# tornos-relay

Cloudflare Workers + SQLite Durable Object relay for Tornos Remote.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/aergic-labs/tornos-relay)

## Setup

1. In Tornos, open **tornos: Tools -> Remote Control** and click **Generate & copy token**.
2. Click **Deploy to Cloudflare** above and paste the token into `TORNOS_TOKEN` when prompted.
3. Paste your `https://<worker>.<subdomain>.workers.dev` URL back into Tornos, click **Connect**, and scan the QR code.

Local dev: copy `.dev.vars.example` to `.dev.vars`, fill in `TORNOS_TOKEN`, then `npm install && npm run dev`.

## How it works

- One Durable Object room (`RELAY_ROOM`) holds all sockets and SQLite state.
- Host connects to `/ws/host`, authenticates with `TORNOS_TOKEN`, then Desktop events flow to paired phones.
- Phones pair via a single-use, 2 minute code (`createPairCode` -> `POST /api/pair`) or the token, and receive an HMAC-signed session cookie.
- WebSocket Hibernation API keeps idle sockets cheap (`ping`/`pong` auto-response).

## Security notes

- `TORNOS_TOKEN` is a shared secret; rotate it in Tornos and redeploy to revoke everything.
- Pair codes are stored hashed, expire in 120 seconds, and are deleted on first use.
- Session cookies are `HttpOnly; Secure; SameSite=Strict`, last 7 days, and are invalidated by `revokePhones` (rotates the signing key stored in SQLite).
- `/api/pair` is rate limited per IP (5 failures -> 5 minute lockout).
- Only one host workspace is connected at a time; another workspace gets `hostConflict` unless it sends `takeover`.

## License

Apache-2.0. See [LICENSE](LICENSE).
