# Deployment

> **The live demo is closed and its server is off.** Only the landing page is online. This guide explains how the whole app ran. To bring it back:
>
> 1. Set `LIVE_DEMO` to `true` in `frontend/src/siteInfo.ts` and take back the "demo is closed" sentences in `frontend/src/locales`.
> 2. In `frontend/vercel.json`, remove `redirects` and add this as the first of the `rewrites`: `{ "source": "/api/(.*)", "destination": "https://sonae-api.fly.dev/api/$1" }`.
> 3. Start the server: GitHub → Actions → Deploy → Run workflow.

Sonae runs on three managed platforms — zero VPS to maintain. A push to `master` deploys the frontend, the backend is deployed by hand.

## Platform overview

| Layer | Platform | What it does | Monthly cost |
|---|---|---|---|
| **Frontend** | [Vercel](https://vercel.com) | Static SPA + rewrites `/api/*` → Fly.io. Global CDN, auto-deploys on Git push. | **$0** (100 GB bandwidth, 6000 build minutes) |
| **Backend** | [Fly.io](https://fly.io) | FastAPI container (256 MB, Tokyo region). Deployed by hand from GitHub Actions. | **$0 trial** → **~$1.94** after (256 MB, 1 shared CPU) |
| **Database** | [Supabase](https://supabase.com) | Managed Postgres. Automatic daily backups, point-in-time recovery. | **$0** (500 MB, 2 projects) |
| **Maps** | [MapTiler](https://maptiler.com) | Outdoor v2 basemap tiles. | **$0** (100k tile requests/month) |
| **Routing** | [Valhalla](https://valhalla.openstreetmap.de) | Free public routing instance (FOSSGIS). | **$0** (fair-use limit: 1 req/s per user) |
| **LLM** | [Google AI Studio](https://aistudio.google.com) | Gemini Flash for route chat. | **$0** (generous free tier) |
| **Email** | [Brevo](https://brevo.com) | SMTP for email-change verification links. | **$0** (300 emails/day) |
| | | **Total** | **$0 free → ~$2/month** |

## How it fits together

```
Browser → Vercel (sonae.io / app.sonae.io, global CDN)
              │
              │  /api/* rewrites proxied to Fly.io
              ↓
          Fly.io (sonae-api.fly.dev, 256 MB FastAPI)
              │
              │  DATABASE_URL
              ↓
          Supabase (managed Postgres, daily backups)
```

- **Vercel** serves the static frontend. It rewrites `/api/*` requests to the Fly.io backend — the browser sees a single origin, so cookies work seamlessly.
- **Fly.io** runs the FastAPI backend in a persistent container (not serverless — no cold starts, no timeouts). Migrations run automatically on every deploy.
- **Supabase** is a managed Postgres with the same PostGIS extensions the Docker dev setup uses. The backend connects to it exactly like it connected to the local Postgres container.

## Setup (one-time)

### 1. Supabase

1. Go to [supabase.com](https://supabase.com) → sign in with GitHub
2. New project: name `sonae`, region closest to your users (e.g. Seoul), generate a password
3. Settings → Database → Connection string → **URI** tab → copy it
4. Looks like: `postgresql://postgres:[PASSWORD]@db.xxxxxx.supabase.co:5432/postgres`

### 2. Fly.io

```bash
# Install CLI
curl -L https://fly.io/install.sh | sh

# Sign up (needs credit card for verification — won't charge)
fly auth signup

# Create the app
cd ~/sonae
fly apps create sonae-api
```

Push secrets (replace placeholders with your real values):

```bash
fly secrets set \
  DATABASE_URL='postgresql://postgres:...@db.xxxxxx.supabase.co:5432/postgres' \
  GOOGLE_CLIENT_ID='...' \
  GOOGLE_CLIENT_SECRET='...' \
  GOOGLE_REDIRECT_URI='https://app.sonae.io/api/auth/google/callback' \
  GEMINI_API_KEY='...' \
  MAPTILER_API_KEY='...' \
  CORS_ORIGINS='["https://sonae.io","https://app.sonae.io"]' \
  APP_BASE_URL='https://app.sonae.io' \
  COOKIE_SECURE='true' \
  COOKIE_SAMESITE='lax' \
  COOKIE_DOMAIN='.sonae.io' \
  ADMIN_EMAILS='your@email.com' \
  SMTP_HOST='smtp-relay.brevo.com' \
  SMTP_PORT='587' \
  SMTP_USER='...' \
  SMTP_FROM='...' \
  BREVO_API_KEY='...' \
  SMTP_FROM_NAME='Sonae'
```

Deploy:

```bash
fly deploy
```

### 3. Vercel

1. Go to [vercel.com](https://vercel.com) → sign in with GitHub
2. **Import** → select `pironc/sonae`
3. Configure before deploying:
   - **Root Directory**: `frontend`
   - **Environment Variables**: `VITE_MAPTILER_API_KEY` = your MapTiler key
4. Deploy
5. Settings → Domains → add `sonae.io` and `app.sonae.io`
6. Update DNS at your registrar (Namecheap):
   - `@` → A record → Vercel's IP
   - `www` → CNAME → `cname.vercel-dns.com`
   - `app` → CNAME → `cname.vercel-dns.com`

### 4. GitHub Actions (deploy backend)

Generate a Fly.io deploy token:

```bash
fly auth token
```

GitHub → repo → Settings → Secrets → Actions → add `FLY_API_TOKEN` = the token.

The backend deploys when you run `.github/workflows/deploy.yml` by hand (Actions → Deploy → Run workflow).

### 5. Google Cloud Console

APIs & Services → Credentials → your OAuth 2.0 Client ID → add `https://app.sonae.io/api/auth/google/callback` as an authorized redirect URI.

## Daily workflow

```bash
# Code, commit, push
git push origin master
```

- **Vercel**: auto-detects push, builds `frontend/`, deploys in ~15 seconds
- **Fly.io**: run the Deploy workflow by hand, it runs `flyctl deploy --remote-only`, builds in Fly.io's cloud, deploys in ~2 minutes
- **Supabase**: nothing to deploy — always on, migrations run automatically when Fly.io starts

## Monitoring

```bash
fly status        # VM health, uptime
fly logs          # stream backend logs
fly secrets list  # list configured secrets
```

Vercel dashboard: deployment history, request logs, analytics.

## Local development

The platforms above are production-only. For local work, Docker Compose is unchanged:

```bash
./dev.sh                     # hot-reload (recommended)
docker compose up --build    # production-style static build
```

Google OAuth in local dev: the backend auto-detects localhost and derives the redirect URI from your request origin. Just register `http://localhost:8080/api/auth/google/callback` in Google Cloud Console.

## Custom domain

Vercel supports custom domains out of the box. To use `sonae.io` / `app.sonae.io`:

1. Vercel → Settings → Domains → add both
2. Namecheap DNS (see step 3 above)
3. Update Fly.io secrets with the real domains:
   - `GOOGLE_REDIRECT_URI` = `https://app.sonae.io/api/auth/google/callback`
   - `APP_BASE_URL` = `https://app.sonae.io`
   - `CORS_ORIGINS` = `["https://sonae.io","https://app.sonae.io"]`
   - `COOKIE_DOMAIN` = `.sonae.io`
4. Add the new redirect URI to Google Cloud Console
