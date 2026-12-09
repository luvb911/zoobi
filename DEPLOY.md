# Deployment

## Vercel (static site)

The repository root contains `vercel.json`, which serves the `web/` directory as a
static site. Importing the repo into Vercel with the default settings is enough:

1. vercel.com → Add New → Project → import `luvb911/zoobi`
2. Framework preset: **Other**. Root directory: `./`. Output directory: `web` (already
   set in `vercel.json`).
3. Deploy. No environment variables are required for the static site.

With no `apiBase` configured, the dashboard runs in **demo workspace** mode: sample
data, labelled, read-only. That is deliberate, not a broken build.

To point the deployed site at a running API, either edit `web/assets/js/config.js`
(`apiBase`) or append `?api=https://your-api-host` once; the value is remembered in
local storage.

### Custom domain
Project → Settings → Domains → add the domain and the DNS records Vercel shows.

## API (Node + PostgreSQL)

The API is a long-running Express process and needs PostgreSQL. It is not deployed by
the static configuration above.

```bash
cd server
cp .env.example .env      # DATABASE_URL, JWT_SECRET, APP_ENCRYPTION_KEY, CORS_ORIGINS
npm install
npm run migrate
npm run seed              # prints demo + admin logins and a test API key
npm start                 # :4000
```

Hosts that run a persistent Node process plus managed Postgres work as-is. If you want
it on Vercel, the API must be restructured into serverless functions with a pooled
Postgres connection (Supabase or Neon pooler); the domain layer is already decoupled
from HTTP, so the change is confined to the transport.

Set `CORS_ORIGINS` to the deployed site origin, e.g. `https://zoobi.vercel.app`.

## GitHub Pages (alternative)

`gh-pages` branch holds the built static site. Currently live at
https://luvb911.github.io/zoobi/ .
