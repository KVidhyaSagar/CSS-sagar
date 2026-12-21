# DataForSEO integration setup

This project now has a server-side DataForSEO Labs connector and a Supabase snapshot store.

## 1. Create the database

1. Create a Supabase project.
2. Open **SQL Editor**.
3. Run the complete contents of `supabase/seo-schema.sql`.

The schema creates:
- `seo_rankings`: dated Google UK organic keyword positions and ranking URLs.
- `seo_sync_runs`: sync history, processed row counts and provider cost.
- `seo_tracked_keywords`: optional priority keyword list for a separate live-SERP tracker.

Row-level security is enabled. The application accesses these tables only from server routes using the service-role key.

## 2. Add Vercel environment variables

In Vercel → Project → Settings → Environment Variables, configure these for **Production**:

| Variable | Where to get it |
| --- | --- |
| `DATAFORSEO_LOGIN` | DataForSEO → API Access |
| `DATAFORSEO_PASSWORD` | DataForSEO → API Access |
| `SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → service_role key |
| `CRON_SECRET` | Generate a random secret of at least 16 alphanumeric characters |

Never use a `NEXT_PUBLIC_` prefix for these values. Never commit the secrets to GitHub or send them in chat.

## 3. Scheduled sync

The Vercel Cron job calls `GET /api/seo/sync` every Monday at 03:00 UTC (08:30 India time). Vercel sends `Authorization: Bearer <CRON_SECRET>` automatically when the environment variable is configured.

Each sync requests up to 1,000 organic ranking keywords per domain, limited to positions 1–100, for United Kingdom / English. The endpoint stores the provider's available search volume, keyword difficulty, CPC, intent, position and ranking URL in dated snapshots.

The Ranked Keywords dataset is updated by DataForSEO weekly. The Monday schedule snapshots that dataset; it should not be described as a daily Google rank check.

## 4. Verify the connection

Open `/api/seo/status` on the production site. It reports whether DataForSEO credentials and the database are configured, whether the database can be reached, and the latest sync record. It never returns credentials.

After deployment, the first scheduled run will execute on the next Monday. For an immediate first run, invoke `GET /api/seo/sync` from an authenticated server-side HTTP client with the exact bearer token; do not put the cron secret in frontend code.

## 5. Provider endpoints used

- DataForSEO Labs → Google → Ranked Keywords (live)
- United Kingdom location, English language
- Organic result positions 1–100
- Search volume, keyword difficulty, CPC and search intent are read from the Ranked Keywords response, avoiding duplicate keyword-metric calls.

The existing page crawler remains separate: it discovers pages and extracts on-page content, not Google rankings.
