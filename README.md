# MalexOS

An open-source, self-hosted **Personal Operating System** built in **Monochrome Obsidian** with **Next.js 16**, **Supabase (Auth + Postgres + RLS)**, and the **WHOOP Developer API v2**.

Every calendar day (`YYYY-MM-DD`) unifies real physiological telemetry from WHOOP cloud syncs with lived daily output: **Workouts**, **Study Sessions**, **Bottle-Based Hydration**, and a **Quick-Bullet → Deep-Detail Daily Journal**.

## Modules

- **Home (`/`):** Essential WHOOP vitals (Recovery %, HRV, RHR, SpO₂, Skin Temp, 4-stage Sleep architecture, Day Strain), a quiet decoupled center hologram mount with subtle recovery aura, 1-tap bottle hydration logging (configurable bottle size & daily bottle goal, default `7 × 500ml = 3.5 L`, `+1 Bottle` / `+½` / `Undo`), instant Quick Journal bullets, and a compact Study block logger.
- **Workout (`/workout`):** Two-column workspace pairing synced **WHOOP Workouts** (circular strain ring, Morning/Afternoon/Evening/Night time-of-day badges, 5-zone HR distribution) with a structured **Training Log** (saved templates, custom exercises, per-set load types & timed holds, last-session ghost hints, local draft persistence, and automatic PR tracking).
- **Journal (`/journal`):** Editorial two-column day-centric archive. Drop quick bullets (`- quick note`) for any date in seconds via atomic Postgres appends, then open that day later to expand bullets into deep markdown alongside that exact day's WHOOP physiology, workouts, hydration bottles, and **Study Sessions** (subject, topic, duration, time-of-day, focus 1–5).
- **Charts (`/charts`):** Precision 2×2 analytical matrix (`14D / 30D / 90D`, 0ms client window switching) plus a **Personal Intelligence Engine**:
  - 30-day rolling personal HRV, RHR, Sleep, and Respiratory Rate baselines (gated at 7 provisional / 14 ready prior days)
  - 7-day vs. 28-day completed Strain Load comparison
  - Sleep architecture (per-night breakdown + stacked history) & latest running sleep debt
  - Morning vs. Afternoon vs. Evening vs. Night workout impact on next-day Recovery & Sleep
  - Sleep → Study Focus & Day Rating correlations
  - Hydration → next-day Recovery & RHR analysis
- **Settings (`/settings`):** WHOOP OAuth v2 connection, incremental sync, **90-day paginated history backfill**, disconnect, bottle & timezone configuration, custom exercise & template management, and full **JSON / CSV** personal data export.
- **Security:** Single-owner password lock (`ALLOWED_OWNER_EMAIL`), HMAC-SHA256 + timestamp-verified WHOOP v2 webhook endpoint, atomic `SECURITY INVOKER` RPCs, and strict per-user Postgres Row Level Security (`RLS`) across every table in `public`.

## Quick Self-Hosting Guide

1. **Create a Supabase project** and apply the migrations in `supabase/migrations/` in chronological order (`01` → `05`).
2. **Create a WHOOP Developer App** at [developer.whoop.com](https://developer.whoop.com):
   - Privacy Policy URL: `https://<your-domain>/privacy`
   - Redirect URI: `https://<your-domain>/api/whoop/callback`
   - Webhook URL (v2): `https://<your-domain>/api/whoop/webhook`
   - Scopes: `read:recovery read:cycles read:sleep read:workout read:profile read:body_measurement offline`
3. **Copy `.env.example` → `.env.local`** and populate your keys (never commit `.env.local`).
4. **Install & run locally:**
   ```bash
   pnpm install
   pnpm dev
   ```
5. **Deploy to Vercel** with the same encrypted environment variables configured in your Vercel project.

## License

MIT
