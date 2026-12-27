# Deploying Alloo

Alloo is a static site. Any static host works; the project is set up for Cloudflare Pages.

## Before the first deploy

1. **Choose the address.** The build assumes `https://alloo.app`. For any other address, such as the free
   `https://<project>.pages.dev`, set it when building: `PUBLIC_SITE_URL=https://<address> pnpm build` (for the GitHub
   deploy, set the repository variable `PUBLIC_SITE_URL`). Links for search engines, the shared preview picture,
   the sitemap and `robots.txt` all use it. A pages.dev name can already be taken by another project; pick a
   free one (for example `alloo-tools`) and use it in place of `alloo` below (for the GitHub deploy, set the
   repository variable `PAGES_PROJECT`).
2. **Send files needs its own small server** (last part of this page). Until it is deployed, that one tool says
   it cannot reach the pairing server; every other tool works without it.
3. **Check the build:** `pnpm build && pnpm test`. Every file must stay under 25 MiB, the limit on Cloudflare Pages.

## Cloudflare Pages (from your machine)

```sh
pnpm install
pnpm build                      # builds the C engines to WASM and the site into apps/web/dist
npx wrangler login              # once, opens the browser
npx wrangler pages deploy apps/web/dist --project-name alloo
```

## Cloudflare Pages (from GitHub)

In the Cloudflare dashboard: Workers & Pages → Create → Pages → Connect to Git → this repo.

- Build command: `npm i -g pnpm@10 && pnpm install && pnpm build`
- Build output directory: `apps/web/dist`
- Environment: `NODE_VERSION=22`, and Zig must be available to the build. Zig is not on the
  Pages build image, so either build locally and deploy with `wrangler pages deploy`, or use a
  GitHub Action that installs Zig, runs `pnpm build` and deploys the `dist` folder.

## Headers

`apps/web/public/_headers` sets long caching for hashed files (`/_astro/*`, `/wasm/*`) and safe
defaults for every page. The Content-Security-Policy is set per page in a `<meta>` tag.

## After deploying

- Open `/robots.txt` and `/sitemap-index.xml`: both must name your address (see "Before the first deploy").
- Share a link in a chat to see the preview picture (`/og.png`).
- Check one tool end to end, then run `node benchmarks/web/compare.mjs` locally against the live
  address to measure real-world loading.

## Automatic deploys (GitHub Actions)

`.github/workflows/check.yml` runs every check on each push and pull request.
`.github/workflows/deploy.yml` deploys `main` to Cloudflare Pages when the repository variable
`DEPLOY_ENABLED` is `true` and the secrets `CLOUDFLARE_API_TOKEN` (permission: Cloudflare Pages –
Edit) and `CLOUDFLARE_ACCOUNT_ID` are set (Settings → Secrets and variables → Actions).

## Pairing server for Send files (Cloudflare Worker)

Send files needs one small server to introduce two devices. It passes a few short connection
messages (at most 16 KB each) between them and never receives file data: files go directly from
one device to the other. There is no relay (TURN) server, so when two networks don't allow a direct
connection the page says so instead of sending files through a server. The code is in
`services/signaling`; it runs on the Workers free plan (Durable Objects with SQLite storage).

Deploy it once, and again after changing `services/signaling`:

```sh
pnpm install
npx wrangler login                                        # once, opens the browser
npx wrangler deploy --config services/signaling/wrangler.toml
```

Then:

1. **Allowed sites.** `ALLOWED_ORIGINS` in `services/signaling/wrangler.toml` lists the site
   addresses that may use the server, separated by commas (default `https://alloo.app`). Pages on
   `localhost` are always allowed. To change it without editing the file, set it in the dashboard
   (Workers & Pages → alloo-signal → Settings → Variables and Secrets) or deploy with
   `--var ALLOWED_ORIGINS:https://alloo.app,https://www.alloo.app`. Include every address the
   site is served from (for example a `*.pages.dev` preview address, if you use it).
2. **Address.** The site expects the server at `https://signal.alloo.app`. Either add that as a
   custom domain for the Worker (Workers & Pages → alloo-signal → Settings → Domains & Routes), or
   build the site with the Worker's own address:
   `PUBLIC_SIGNAL_URL=https://alloo-signal.<your-subdomain>.workers.dev pnpm build` (for the
   GitHub deploy, set the repository variable `PUBLIC_SIGNAL_URL`). The address is also added to
   the Send files page's Content-Security-Policy at build time.
3. **Check it.** `https://<server address>/health` answers `ok`. Then open Send files on two
   devices and send a small file.

Nothing secret is needed: the Worker has no API keys, and rooms are deleted ten minutes after
their last message (thirty minutes after they were made at the latest).

The Worker uses three Durable Object classes: `Room`, `Code` and `Guard` (wrong codes per
address). `Guard` was added in migration `v2` in `wrangler.toml`; `wrangler deploy` applies it, with
nothing to do by hand.

### How Send files stays safe

- **The sender decides.** When a device joins, both screens show the same four words, made from
  the encryption fingerprints of both devices' connection, and the sender sees a rough description
  of the other device ("Android phone · Chrome"). No file names or data leave until the sender
  presses *Send to this device* and the receiver presses *Receive N files*. *Not this device* ends
  the connection and makes a new code. If the pairing server were changed to sit between the two
  devices, the words would almost certainly not match (four words from 256 are 32 bits).
- **Guessing codes is slow, and a code works once.** Codes are six digits, so each address (an IPv4 address, or an
  IPv6 /64) may type at most 5 wrong codes a minute, counted for every server instance. Once a
  receiver has joined, the code stops working and the room refuses everyone else, even after both
  leave; a room is locked after 20 refused joins. Only rooms the server made can be joined.
- **The server passes on only what it must.** Offer, answer and network-address messages are
  checked field by field (sizes, types, which side may send which) and rebuilt from the known
  fields before they are passed on; anything else is refused. Binary or oversized messages close
  the connection at once, and five bad messages close it too.
- **Known limits.** Like any direct connection, each device learns the other's public IP address
  while connecting, before the sender says yes (browsers hide local network addresses behind
  random `.local` names). Requests from this computer (local development) skip the
  rooms-per-minute limit. A browser keeps received files in its own storage until they are saved,
  so very large transfers need that much free space; one transfer is at most 50 GB and 10,000 files.

### Locally

`pnpm signal:dev` runs the same Worker on `http://127.0.0.1:8789` without an account (rooms per minute are not
limited for requests from this computer). Send files
pages opened from `localhost` use it, and the browser tests start it automatically.
