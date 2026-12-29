# MalexOS — Project Architecture Brief

Open-source, self-hosted personal operating system powered by **Next.js 16 (App Router + Tailwind v4)**, **Supabase (Auth + Postgres + RLS)**, and the **WHOOP Developer API v2**.

## Design System (`docs/DESIGN.md` — Monochrome Obsidian)
- Quiet obsidian tonal surfaces (`#0E0E0E` → `#141313` → `#1C1B1C` → `#201F20`) with `1px` hairline borders (`#47464B`, `#2A292D`).
- Typography: `Alata` (display/headings), `Instrument Sans` (UI & journaling), `Source Code Pro` (tabular telemetry & timestamps).
- Biological signal colors (`#1FD66C`, `#F59E0B`, `#EF4444`, `#818CF8`, `#22D3EE`) are strictly reserved for WHOOP physiological telemetry and hydration.
- Floating top pill navigation: `Home` (`/`), `Workout` (`/workout`), `Journal` (`/journal`), `Charts` (`/charts`) + WHOOP Sync status + Settings gear (`/settings`).

## Core Rules
1. **100% Real Data Only:** No mock/demo telemetry modes, no simulated heart rate, no browser Web Bluetooth gimmicks. Always show real WHOOP cloud syncs with exact timestamps or calm empty states.
2. **Quiet Hologram Mount:** Keep `src/components/HologramMount.tsx` minimal and decoupled so custom hologram ideas can be dropped in cleanly later.
3. **Public GitHub Repo — Zero Secrets:** Never commit `.env*` (except `.env.example`), `.local/`, tokens, or personal emails.
4. **Strict Supabase RLS:** Every table in `public` enforces `TO authenticated` per-user RLS (`(select auth.uid()) = user_id`). Keep SQL migrations in `supabase/migrations/`.
5. **Clean Builds:** `pnpm lint` and `pnpm build` must pass with zero errors.
