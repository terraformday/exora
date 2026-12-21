# Exora Magazine website

Static site for Exora Magazine, an independent magazine for people who choose to live
together: coliving, cohousing, eco-villages, shared homes and communities.

- `index.html`: landing page
- `about.html`: the story behind Exora Magazine
- `policies.html`: privacy, pre-orders and refunds
- `gift/`: one page per downloadable gift card, so downloads show up in analytics
- `social/`: Instagram tiles (Drive is the current source for social)
- `favicon.svg`: browser tab icon

No build step: the repository root is the site.

Served by the Cloudflare Worker `exora` (`wrangler.jsonc`). Cloudflare Workers Builds publishes every
push to `main` with `npx wrangler deploy`, so a push to `main` is a live deploy, live within a few minutes.
There is no staging. `.assetsignore` keeps the repository's own files off the site.
`npm run check:push` checks every link before a push.

Run it locally with any static server, for example:

    python3 -m http.server 8787
