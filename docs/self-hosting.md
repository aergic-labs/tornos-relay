# Self-host with workerd

[workerd](https://workerd.dev) is the open source runtime behind Workers. It reads this repo's `wrangler.jsonc` as is, so the same code runs on your own machine with no Cloudflare account and no secret files.

You need Node 20+ and a box your phone can reach.

## Run it locally

```sh
npm install
npm run start
```

That builds `dist/relay.mjs` and serves http://localhost:8787. State lands in `.cloudflare/state/workerd/v1`.

Trigger first-time bootstrap and read the one-time code from the server terminal:

```sh
curl http://localhost:8787/api/bootstrap
```

The server prints a single-use 5-minute bootstrap code to stdout (`[tornos-relay] Bootstrap code: ...`). In Tornos, open `tornos: Tools -> Remote Control` -> **Self-hosted**, enter `http://localhost:8787` and the bootstrap code, and click **Pair host**. Tornos registers its hybrid Ed25519 + ML-DSA-65 public key (stored in DO SQLite), connects, and shows the pairing QR code. Restarts need nothing.

**Phones need HTTPS.** Session cookies are `Secure`, so browsers only keep them over `https://` or on `localhost`. A phone hitting `http://192.168.1.20:8787` pairs, then looks signed out right away. Put TLS in front before testing from a phone.

For local hacking, `npm run dev` runs Wrangler instead of bare workerd. Same config, more logs.

## VPS with TLS

Run the relay as a service and let Caddy handle certificates.

`/etc/systemd/system/tornos-relay.service`:

```ini
[Unit]
Description=tornos relay
After=network.target

[Service]
WorkingDirectory=/srv/tornos-relay
ExecStart=/srv/tornos-relay/node_modules/.bin/workerd serve --experimental . --data-dir=/srv/tornos-relay-data
Restart=always
User=tornos

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl enable --now tornos-relay
```

`/etc/caddy/Caddyfile`:

```
relay.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

Caddy gets the cert and proxies WebSockets with no extra config. workerd with a Wrangler config serves plain HTTP and does no compression or caching, so the proxy earns its keep.

Hit `https://relay.example.com/api/bootstrap`, grab the bootstrap code from `journalctl -u tornos-relay -n 20`, and pair in Tornos's **Self-hosted** tab.

## Docker

The image is `cloudflare/workerd`. It has no esbuild, so build the bundle first and keep `no_bundle: true` in `wrangler.jsonc`.

```sh
npm install
npm run build
docker build -t tornos-relay .
docker run -d --name tornos-relay --restart unless-stopped \
  -v tornos-relay-data:/data \
  -p 127.0.0.1:8787:8787 \
  tornos-relay --experimental --data-dir=/data
```

The container serves http://127.0.0.1:8787. Put Caddy or nginx in front for TLS, same as above. Volume `tornos-relay-data` holds Durable Object state (including the paired host public key), so it survives restarts and image rebuilds.

Trigger bootstrap (`curl http://127.0.0.1:8787/api/bootstrap`) and read the one-time code from `docker logs tornos-relay`.

`--experimental` is not optional here: static assets and the `ASSETS` binding are still experimental in workerd.

## Re-pairing a new VS Code machine

Once paired, `/api/bootstrap` refuses new hosts. To pair a different machine, either wipe `--data-dir` or start the relay once with `TORNOS_REBOOTSTRAP=1`, pair the new machine, then remove the env var.

## Updating

```sh
git pull
npm install
npm run build
```

Restart the service, or rebuild and restart the container. State in `--data-dir` (or `.cloudflare/state/workerd/v1`) carries over.
