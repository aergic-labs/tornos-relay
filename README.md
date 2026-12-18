# tornos-relay

Cloudflare Worker + Durable Object relay for [Tornos](https://tornos.dev) Remote. It passes chat frames between your VS Code window and a phone or browser.

**You probably don't need this repo.** In Tornos, open `tornos: Tools -> Remote Control` and click **Deploy to Cloudflare**. Tornos deploys the relay, sets the secret, connects, and shows the pairing QR code. That relay ships inside the extension, so it updates with Tornos.

This repo is for the two paths where you own the relay:

- **[Deploy from your own fork or clone](docs/fork-and-deploy.md)**: the Worker lives in your Cloudflare account and your GitHub repo.
- **[Self-host with workerd](docs/self-hosting.md)**: your laptop, a VPS, or Docker. No Cloudflare account at all.

## What it is

- One Durable Object room holds every socket and all SQLite state.
- The extension connects to `/ws/host` with `TORNOS_TOKEN` and streams chat events down.
- Browsers pair with a single-use code (`POST /api/pair`) and get an `HttpOnly` cookie, or sign in with the token.
- WebSocket Hibernation keeps idle sockets off the meter.
- `public/` is the whole web client: no build step, no framework.

## Layout

| Path | What |
| --- | --- |
| `src/index.ts` | Router: `/ws/*` and `/api/*` to the room, everything else to static assets |
| `src/relayRoom.ts` | The Durable Object: host auth, pairing, fan-out, revocation |
| `src/auth.ts` | Constant-time compare, HMAC session cookies, pair code hashing |
| `public/` | Mobile and desktop web client |
| `wrangler.jsonc` | Worker config for both Cloudflare and workerd |

## Security

- `TORNOS_TOKEN` is a shared secret. Rotate it in Tornos and redeploy to kick every host and browser.
- Pair codes are stored hashed, expire in 2 minutes, and burn on first use.
- Session cookies last 7 days. **Sign out all browsers** in Tornos rotates the signing key.
- `/api/pair` locks an IP out for 5 minutes after 5 failures.
- One host workspace at a time. A second window gets `hostConflict` until it takes over.
- The Worker can read frames in transit. TLS ends at Cloudflare (or your proxy), so there is no end to end encryption.

## License

Apache-2.0. See [LICENSE](LICENSE).
