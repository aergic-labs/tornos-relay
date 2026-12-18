# Deploy from your own fork or clone

You own the Worker and the repo. Three ways to get it live, pick one.

Grab a token first. In Tornos: `tornos: Tools -> Remote Control` -> **Copy token**. If there is none yet, open **Manual relay URL / token** and click **Generate & copy token**.

## Deploy to Cloudflare button

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/aergic-labs/tornos-relay)

1. Click the button. Cloudflare copies the repo into your GitHub account.
2. It runs `npm run build` then `npm run deploy`, and asks for `TORNOS_TOKEN`. Paste the token.
3. Copy the `https://tornos-relay.<subdomain>.workers.dev` URL it prints.

From there it is your repo, so `git pull` and `npm run deploy` handle updates.

## Wrangler from a clone

```sh
git clone https://github.com/YOUR-USER/tornos-relay.git
cd tornos-relay
npm install
npx wrangler login
npx wrangler secret put TORNOS_TOKEN
npm run deploy
```

`npm run deploy` builds `dist/relay.mjs` first, then deploys. Wrangler prints the workers.dev URL.

`npx wrangler login` asks for a lot of scopes by default. To narrow it to what this relay touches:

```sh
npx wrangler login --scopes account:read user:read workers_scripts:write
```

## API token instead of OAuth

For CI, containers, or anything headless.

1. Create a token with **Workers Scripts: Edit** and **Account Settings: Read**. This [pre-filled link](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%5D&accountId=*&zoneId=all&name=Tornos%20Remote) ticks both.
2. Then:

```sh
export CLOUDFLARE_API_TOKEN=...
export CLOUDFLARE_ACCOUNT_ID=...
npx wrangler secret put TORNOS_TOKEN
npm run deploy
```

## Point Tornos at it

1. In Tornos, open **Manual relay URL / token**.
2. Paste the workers.dev URL, click **Save URL**.
3. Click **Connect**, then **Show pairing QR code**.
4. Scan the code, or hit **Copy pairing link** and open it on the device.

## Update later

```sh
git pull
npm run deploy
```

Durable Object state lives on Cloudflare, not in the repo, so paired browsers stay paired across deploys.

One catch: if you deploy your own copy, don't use **Update relay on Cloudflare** in Tornos. That button deploys the relay bundled with the extension over yours.
