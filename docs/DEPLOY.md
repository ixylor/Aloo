# Deploying Alloo

Alloo is a static site. Any static host works; the project is set up for Cloudflare Pages.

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

- Change the site address in `apps/web/astro.config.mjs` (`site`) if you use your own domain,
  so canonical links and the sitemap point to it.
- Check one tool end to end, then run `node benchmarks/web/compare.mjs` locally against the live
  address to measure real-world loading.

## Automatic deploys (GitHub Actions)

`.github/workflows/check.yml` runs every check on each push and pull request.
`.github/workflows/deploy.yml` deploys `main` to Cloudflare Pages when the repository variable
`DEPLOY_ENABLED` is `true` and the secrets `CLOUDFLARE_API_TOKEN` (permission: Cloudflare Pages –
Edit) and `CLOUDFLARE_ACCOUNT_ID` are set (Settings → Secrets and variables → Actions).
