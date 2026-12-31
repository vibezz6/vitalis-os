# MalexOS — Project Architecture Brief

Open-source, self-hosted personal operating system powered by **Next.js 16 (App Router + Tailwind v4)**, **Supabase (Auth + Postgres + RLS)**, and the **WHOOP Developer API v2**. Wave 10–12 keep the product on real synced data, atomic RPCs, and a quiet monochrome shell.

## Design System (`docs/DESIGN.md` — Monochrome Obsidian)
- Quiet obsidian tonal surfaces (`#0E0E0E` → `#141313` → `#1C1B1C` → `#201F20`) with `1px` hairline borders (`#47464B`, `#2A292D`).
- Typography: `Alata` (display/headings), `Instrument Sans` (UI & journaling), `Source Code Pro` (tabular telemetry & timestamps).
- Biological signal colors (`#1FD66C`, `#F59E0B`, `#EF4444`, `#818CF8`, `#22D3EE`) are strictly reserved for WHOOP physiological telemetry and hydration.
- Floating top pill navigation: `Home` (`/`), `Today` (`/today`), `Workout` (`/workout`), `Journal` (`/journal`), `Charts` (`/charts`) + WHOOP Sync status + Settings gear (`/settings`).
- Settings and the ambient focus strip stay monochrome. Color on those surfaces is reserved for the WHOOP recovery status dot.

## Routes
- `/` Home — WHOOP vitals, hydration, Today glance, quick journal, quiet `#hologram-mount`.
- `/today` — Daily Protocol, tasks / Top 3, weekly recurring tasks, Horizons, scratchpad, morning/evening rituals, Travel mode, Focus Timer + Document PiP, Vault (`?view=vault`).
- `/workout` — WHOOP workouts + training log with 120-day ghost history, keyboard set flow, overload hints, and plate calculator.
- `/journal` — Day archive, bullets → markdown, study sessions, Weekly Review (`?view=review`).
- `/charts` — 14D / 30D / 90D intelligence matrix, quieter honest unlock gates, 91-day Consistency Heatmap, N-of-1 Lab (`?view=lab`).
- `/settings` — WHOOP sync, profile, Life OS restore, focus alerts, Vault clipper, JSON/CSV exports, Backup Restore, Obsidian ZIP, 7-day Markdown copy, account (email + privacy + sign out).
- `/capture` — Web clipper landing page for the Settings bookmarklet.
- `/login` — `"Welcome, Alex"` owner sign-in / claim. No password-reset UI.
- `/privacy` — Public privacy policy.

## Core Rules
1. **100% Real Data Only:** No mock/demo telemetry modes, no simulated heart rate, no browser Web Bluetooth gimmicks. Always show real WHOOP cloud syncs with exact timestamps or calm empty states. Persist through Supabase Postgres with RLS.
2. **Quiet Hologram Mount:** Keep `src/components/HologramMount.tsx` and `#hologram-mount` minimal and decoupled so custom hologram ideas can be dropped in cleanly later.
3. **Public GitHub Repo — Zero Secrets:** Never commit `.env*` (except `.env.example`), `.local/`, tokens, or personal emails.
4. **Strict Supabase RLS:** Every table in `public` enforces `TO authenticated` per-user RLS (`(select auth.uid()) = user_id`). Keep SQL migrations in `supabase/migrations/` and apply them in order `01` → `13`. Verify the chain with `node scripts/check-migrations.mjs`.
5. **Token handling:** WHOOP access and refresh tokens are stored with AES-256-GCM. Prefer `WHOOP_TOKEN_ENCRYPTION_KEY`; legacy `WHOOP_CLIENT_SECRET` ciphertext re-encrypts on next use. Never log or document real tokens, webhook secrets, or owner emails.
6. **Atomic writes:** Journal, task, habit, vault, and related mutations go through `SECURITY INVOKER` RPCs so RLS stays in force.
7. **Universal capture:** `⌘K` / `Ctrl+K` opens Quick Capture (`Search | Note | Task | Link`) from anywhere in the shell.
8. **Clean Builds:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` must pass with zero errors.
9. **Account surface:** Settings `AccountCard` stays email + privacy policy + sign out. Do not add password-reset UI.
10. **Background WHOOP sync:** Vercel Schedules hit `/api/whoop/reconcile` so incremental sync continues without a browser session.

## Wave 12 product notes
- Today supports morning lock-in, evening shutdown, Travel mode, planned-rest / travel habit exemptions, and lean weekly task recurrence.
- Charts stay honest: correlation copy waits for the raised sample gates, HRV CV / sleep timing / illness signals stay locked until baselines exist, and the Consistency Heatmap covers 91 days.
- Workout logging is keyboard-first, with progressive overload suggestions and a per-side plate calculator.
- Settings can restore a MalexOS JSON backup, download an Obsidian ZIP, and copy the last 7 days of journal Markdown.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
