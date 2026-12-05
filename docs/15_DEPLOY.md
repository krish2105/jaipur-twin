# 15 — Deploy

The City layer is static files. The EventFlow API is optional in production because the web app carries
an offline snapshot.

## 1. Static site on Cloudflare Workers (static assets)
Limits checked 5 Dec 2026 (re-check on the Cloudflare limits page before relying on them):
individual static asset 25 MiB; 20,000 files per Worker version on the free plan, 1,00,000 on paid;
requests to static assets are free and unlimited.

```
apps/web/dist/
  index.html                      no-cache
  assets/*.[hash].js|css          immutable
  fonts/*                         immutable
  scene/current.json              no-cache
  scene/<hash>/manifest.json      immutable
  scene/<hash>/c_*.bin, *.png, *.jpg, *.json, models/*.glb     immutable
  cache/                          offline API snapshot, immutable per build
```

`wrangler.jsonc` (shape; confirm field names in the current Cloudflare docs):
```jsonc
{
  "name": "jaipur-twin",
  "compatibility_date": "<today>",
  "assets": { "directory": "./apps/web/dist", "not_found_handling": "single-page-application" }
}
```
`apps/web/public/_headers`:
```
/scene/current.json
  Cache-Control: no-cache
/scene/*
  Cache-Control: public, max-age=31536000, immutable
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/index.html
  Cache-Control: no-cache
```
Checks before `wrangler deploy`:
- `make scene-check` passes (no file over 25 MiB; file count under the plan limit).
- Compression: the host serves `.bin` and `.json` with Brotli or gzip. Verify with a response header
  check; if `.bin` is not compressed by default, serve it as `application/octet-stream` and confirm, or
  pre-compress and set `Content-Encoding` in a small Worker.
- CSP: `default-src 'self'`; `worker-src 'self' blob:`; `img-src 'self' blob: data:`;
  `connect-src 'self' <api origin>`. No third-party scripts. Fonts self-hosted.

Any static host works the same way (GitHub Pages, Netlify, Vercel static, an object store behind a
CDN). The only requirements are plain file serving, long cache lifetimes and compression.

## 2. API (optional)
- Container: `apps/api` with `uvicorn`, one small instance, scale to zero.
- Environment: `DEMO_MODE=offline` by default. For live agents set `DEMO_MODE=live`, `LLM_MODEL`
  and `ANTHROPIC_API_KEY` in the host's secret store (never in the repo, never in the web bundle).
- CORS locked to the site origin. Rate limit per IP. Request size limit. No request bodies logged.
- A spend alert on the model account **before** turning live mode on.
- Stateless: any instance can answer any request; the decisions log goes to a small managed store or
  is disabled on the public demo (public visitors' "approvals" are not real decisions).

## 3. Offline snapshot
`make snapshot` calls the API for every preset scenario (forecast, baseline, agent run, approved
re-simulation) and writes the responses to `apps/web/public/cache/`. The web app uses the snapshot when
the API is unreachable and shows the notice "Showing saved results". The public site can run on the
snapshot alone.

## 4. Service worker
Cache the app shell and fonts on install. Cache scene files as they are fetched (cache-first, they are
immutable). Never cache `current.json` or `index.html` beyond the network round trip. Bump the cache
name with the app version; delete old caches on activate.

## 5. Smoke test after deploy
1. Open the public URL on a desktop: Walled City view in under 5 s on a 20 Mbit/s connection.
2. Open it on a mid-range Android phone: Auto picks Lite, the city is usable.
3. About panel: counts equal the manifest; every dataset is credited.
4. EventFlow: load the JLF scenario; the snapshot notice appears if the API is off.
5. Reload with the network off: Explore still works for areas already visited.
6. Record first-view bytes and time to first building in `docs/WHAT_IS_DEPLOYED.md`.

## 6. `docs/WHAT_IS_DEPLOYED.md` (write it, keep it true)
Scene hash and build date; Overture release; what is live (static site only, or site + API);
demo mode; which model if live; what is synthetic; known issues.

## 7. Analytics
If you add analytics, use a cookieless, privacy-preserving counter and say so in About. No session
replay, no fingerprinting.
