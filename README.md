# MalexOS

An open-source, self-hosted **Personal Operating System** built in **Monochrome Obsidian** with **Next.js 16**, **Supabase (Auth + Postgres + RLS)**, and the **WHOOP Developer API v2**.

Every calendar day (`YYYY-MM-DD`) unifies real physiological telemetry from WHOOP cloud syncs with lived daily output: **Workouts**, **Focus / Study Sessions**, **Bottle-Based Hydration**, **Tasks**, **Habits**, **Horizons**, a **Vault**, and a **Quick-Bullet → Deep-Detail Daily Journal**.

## Modules

- **Home (`/`):** Essential WHOOP vitals (Recovery %, HRV, RHR, SpO₂, Skin Temp, 4-stage Sleep architecture, Day Strain), a quiet untouched `#hologram-mount` with subtle recovery aura, 1-tap bottle hydration logging (configurable bottle size & daily bottle goal, default `7 × 500ml = 3.5 L`, `+1 Bottle` / `+½` / `Undo`), a Today glance (Top 3, Daily Protocol, Focus timer), and instant Quick Journal bullets.
- **Today (`/today`):** Life OS workspace for the current day — Top 3 MITs and inbox tasks with lean **weekly recurrence**, **Daily Protocol** habits with planned-rest and travel exemptions, **Travel mode**, morning lock-in and evening shutdown rituals, **Horizons** with milestones, scratchpad, **Focus Timer** (stopwatch / pomodoro / countdown, optional 1–5 rating, Document PiP), and the **Vault** (`/today?view=vault`).
- **Workout (`/workout`):** Two-column workspace pairing synced **WHOOP Workouts** (circular strain ring, Morning/Afternoon/Evening/Night time-of-day badges, 5-zone HR distribution) with a structured **Training Log** (saved templates, custom exercises, per-set load types & timed holds, last-session ghost hints kept for 120 days, keyboard set flow, progressive overload hints, plate calculator, local draft persistence, and automatic PR tracking).
- **Journal (`/journal`):** Editorial two-column day-centric archive. Drop quick bullets (`- quick note`) for any date in seconds via atomic Postgres appends, then open that day later to expand bullets into deep markdown alongside that exact day's WHOOP physiology, workouts, hydration bottles, and **Study Sessions** (subject, topic, duration, time-of-day, focus 1–5). **Weekly Review** lives at `/journal?view=review`.
- **Charts (`/charts`):** Precision 2×2 analytical matrix (`14D / 30D / 90D`, 0ms client window switching), a quieter honest **Personal Intelligence Engine**, and a **91-day Consistency Heatmap**:
  - 30-day rolling personal HRV, RHR, Sleep, and Respiratory Rate baselines (gated at 7 provisional / 14 ready prior days)
  - HRV coefficient of variation, circular sleep timing / social jetlag, and multi-night illness early-warning (locked until baselines exist)
  - 7-day vs. 28-day completed Strain Load comparison
  - Sleep architecture (per-night breakdown + stacked history) & latest running sleep debt
  - Morning vs. Afternoon vs. Evening vs. Night workout impact on next-day Recovery & Sleep (paired-day gates stay silent until the sample is honest)
  - Sleep → Study Focus & Day Rating correlations
  - Hydration → next-day Recovery & RHR analysis
  - N-of-1 Lab at `/charts?view=lab`
- **Settings (`/settings`):** WHOOP OAuth v2 connection, incremental sync, **90-day paginated history backfill**, last-webhook timestamp, disconnect, bottle & timezone configuration, opt-in focus timer alerts, Vault web clipper bookmarklet, custom exercise & template management, **JSON / CSV** personal data export, **Backup Restore**, **Obsidian ZIP**, and **7-day Markdown copy**.
- **Capture (`/capture`):** Web clipper landing page used by the Settings bookmarklet to save a URL and title into Vault.
- **Login (`/login`):** Owner sign-in / claim screen headed **Welcome, Alex**. No password-reset UI.
- **Privacy (`/privacy`):** Public privacy policy for WHOOP OAuth and self-hosting.
- **Command palette:** Universal `⌘K` / `Ctrl+K` Quick Capture with `Search | Note | Task | Link`.
- **Background sync:** Vercel Schedules call `/api/whoop/reconcile` so WHOOP data keeps syncing without an open browser tab.
- **Security:** Single-owner lock (`ALLOWED_OWNER_EMAIL`), AES-256-GCM encryption for stored WHOOP tokens (`WHOOP_TOKEN_ENCRYPTION_KEY` preferred, with legacy `WHOOP_CLIENT_SECRET` fallback + re-encrypt), HMAC-SHA256 + timestamp-verified WHOOP v2 webhook endpoint, atomic `SECURITY INVOKER` RPCs, and strict per-user Postgres Row Level Security (`RLS`) across every table in `public`.

Navigation is five top-level pills: `Home · Today · Workout · Journal · Charts`, plus the Settings gear. Color is reserved for WHOOP physiological telemetry; chrome stays monochrome.

## Quick Self-Hosting Guide

1. **Create a Supabase project** and apply the migrations in `supabase/migrations/` in chronological order (`01` → `16`). Confirm the chain with `node scripts/check-migrations.mjs`.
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
5. **Verify the tree:**
   ```bash
   pnpm test
   pnpm typecheck
   pnpm lint
   ```
6. **Deploy to Vercel** with the same encrypted environment variables configured in your Vercel project. Enable the WHOOP reconcile schedule so background sync can run.

## License

MIT

## MalexOS Desktop (macOS)

Always-on lightweight (~2.9 MB) native macOS companion wrapping the live MalexOS web app with Menu Bar WHOOP HUD, global `⌥Space` Spotlight capture, on-demand `⌘⇧V` on-device Vision OCR, 24/7 privacy-safe Deep Work / late-night screen telemetry correlated against WHOOP recovery & sleep, Circadian Guard nudges, local Obsidian Markdown mirror, and optional click-through Ambient Hologram widget.

```bash
# Run native Swift unit tests (Command Line Tools only — no Xcode IDE required)
cd desktop/MalexOS && swift run MalexOSTestRunner

# Build, icon-render, and ad-hoc sign desktop/dist/MalexOS.app
./scripts/build-macos-app.sh

# Install to /Applications and launch
./desktop/dist/"Install MalexOS.command"
```
