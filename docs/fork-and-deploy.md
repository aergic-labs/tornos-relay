# Deploy from your own fork or clone

You own the Worker and the repo. Three ways to get it live, pick one. No secrets are required: the relay pairs with your VS Code hybrid Ed25519 + ML-DSA-65 public key via a one-time bootstrap code.

Tip: change `"name"` in `wrangler.jsonc` from `"tornos-relay"` to a non-predictable two-word name (like `"cedar-lantern"`) so your hostname does not stand out in Certificate Transparency logs.

## Deploy to Cloudflare button

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/aergic-labs/tornos-relay)

1. Click the button. Cloudflare copies the repo into your GitHub account.
2. It runs `npm run build` then `npm run deploy`.
3. Copy the `https://<worker>.<subdomain>.workers.dev` URL it prints.

From there it is your repo, so `git pull` and `npm run deploy` handle updates.

## Wrangler from a clone

```sh
git clone https://github.com/YOUR-USER/tornos-relay.git
cd tornos-relay
npm install
npx wrangler login --scopes account:read user:read workers_scripts:write
npm run deploy
```

`npm run deploy` builds `dist/relay.mjs` first, then deploys. Wrangler prints the workers.dev URL.

## API token instead of OAuth

For CI, containers, or anything headless.

1. Create a token with **Workers Scripts: Edit** and **Account Settings: Read**. This [pre-filled link](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%5D&accountId=*&zoneId=all&name=Tornos%20Remote) ticks both.
2. Then:

```sh
export CLOUDFLARE_API_TOKEN=...
export CLOUDFLARE_ACCOUNT_ID=...
npm run deploy
```

## Pair Tornos with your deployed Worker

1. Open `https://<worker>.<subdomain>.workers.dev/api/bootstrap` once while tailing Worker logs (`npx wrangler tail` or the Cloudflare Dashboard Logs tab) to read the 5-minute bootstrap code.
2. In Tornos, open `tornos: Tools -> Remote Control` -> **Self-hosted**.
3. Paste the workers.dev URL and the bootstrap code, then click **Pair host**.
4. Scan the QR code, or click **Copy pairing link** and open it on the device.

## Update later

```sh
git pull
npm run deploy
```

Durable Object state (including your host public key and paired browser sessions) lives on Cloudflare, not in the repo, so everything stays paired across deploys.

One catch: if you deploy your own copy, don't use **Update relay on Cloudflare** in Tornos. That button deploys the relay bundled with the extension over yours.
