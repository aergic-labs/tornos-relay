# tornos-relay

Cloudflare Worker + Durable Object relay for [Tornos](https://tornos.dev) Remote. It passes chat frames between your VS Code window and a phone or browser.

**You probably don't need this repo.** In Tornos, open `tornos: Tools -> Remote Control` and click **Deploy to Cloudflare**. Tornos generates a post-quantum hybrid Ed25519 + ML-DSA-65 keypair in your OS keychain, deploys the bundled relay with a randomized Worker name and your public key, connects, and shows the pairing QR code. That relay ships inside the extension, so it updates with Tornos.

This repo is for the two paths where you own the relay:

- **[Deploy from your own fork or clone](docs/fork-and-deploy.md)**: the Worker lives in your Cloudflare account and your GitHub repo.
- **[Self-host with workerd](docs/self-hosting.md)**: your laptop, a VPS, or Docker. No Cloudflare account and no secret files.

## What it is

- One Durable Object room holds every socket and all SQLite state.
- VS Code authenticates on `/ws/host` via hybrid Ed25519 + ML-DSA-65 (FIPS 204) challenge-response. The relay stores only the host public key (no shared secret anywhere).
- Browsers pair with a single-use 2-minute code (`POST /api/pair`) and get an `HttpOnly` cookie.
- WebSocket Hibernation keeps idle sockets off the meter.
- `public/` is the whole web client: no build step, no framework.

## Layout

| Path | What |
| --- | --- |
| `src/index.ts` | Router: `/ws/*` and `/api/*` to the room, everything else to static assets |
| `src/relayRoom.ts` | The Durable Object: hybrid Ed25519 + ML-DSA-65 host auth, bootstrap, pairing, fan-out, revocation |
| `src/auth.ts` | WebCrypto Ed25519 + ML-DSA-65 verify, constant-time compare, HMAC session cookies, code hashing |
| `public/` | Mobile and desktop web client |
| `wrangler.jsonc` | Worker config for both Cloudflare and workerd |

## Security

- **Zero relay secrets**: the relay holds only the host's hybrid Ed25519 + ML-DSA-65 public key (set via `vars.HOST_PUBKEY` on Cloudflare deploy or locked into DO SQLite via a one-time 5-minute stdout bootstrap code on self-host).
- **Rotate host key** in Tornos rotates the hybrid keypair in-band over the active WebSocket and signs out every browser.
- Pair codes are stored hashed, expire in 2 minutes, and burn on first use.
- Session cookies last 7 days. **Sign out all browsers** in Tornos rotates the cookie signing key.
- `/api/pair` and `/api/bootstrap` lock an IP out for 5 minutes after 5 failures.
- One host workspace at a time. A second window gets `hostConflict` until it takes over.
- The Worker can read frames in transit. TLS ends at Cloudflare (or your proxy), so there is no end-to-end encryption.

## License

Apache-2.0. See [LICENSE](LICENSE).
