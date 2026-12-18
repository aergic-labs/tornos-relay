# Self-host with workerd

[workerd](https://workerd.dev) is the open source runtime behind Workers. It reads this repo's `wrangler.jsonc` as is, so the same code runs on your own machine. No Cloudflare account.

You need Node 20+ and a box your phone can reach.

## Run it locally

```sh
npm install
cp .dev.vars.example .dev.vars
```

Put a token in `.dev.vars` (generate one in Tornos: **Manual relay URL / token** -> **Generate & copy token**), then:

```sh
npm run start
```

That builds `dist/relay.mjs` and serves http://localhost:8787. State lands in `.cloudflare/state/workerd/v1`.

Check it answers:

```sh
curl http://localhost:8787/api/status
```

In Tornos, paste `http://localhost:8787` into **Manual relay URL / token**, save the same token, connect, then open the pairing link in a browser on that machine.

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
Environment=TORNOS_TOKEN=change-me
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

Point Tornos at `https://relay.example.com`.

## Docker

The image is `cloudflare/workerd`. It has no esbuild, so build the bundle first and keep `no_bundle: true` in `wrangler.jsonc`.

```sh
npm install
npm run build
docker build -t tornos-relay .
docker run -d --name tornos-relay --restart unless-stopped \
  -e TORNOS_TOKEN=change-me \
  -v tornos-relay-data:/data \
  -p 127.0.0.1:8787:8787 \
  tornos-relay --experimental --data-dir=/data
```

The container serves http://127.0.0.1:8787. Put Caddy or nginx in front for TLS, same as above. Volume `tornos-relay-data` holds Durable Object state, so it survives restarts and image rebuilds.

`--experimental` is not optional here: static assets and the `ASSETS` binding are still experimental in workerd.

## Updating

```sh
git pull
npm install
npm run build
```

Restart the service, or rebuild and restart the container. State in `--data-dir` (or `.cloudflare/state/workerd/v1`) carries over.

## Notes

- workerd is not a hardened sandbox. Run code you trust.
- One process uses one core. Fine for a single chat.
- Clustering several machines is experimental and not needed for this relay.
