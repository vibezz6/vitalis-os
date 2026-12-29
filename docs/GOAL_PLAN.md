# MalexOS — Master Goal & Architecture Plan

## Vision
Build **MalexOS** into a real, long-term **Personal Operating System** where **every calendar day (`YYYY-MM-DD`)** unifies real physiological data from the **WHOOP Developer API v2** with lived daily output: **Workouts**, **Study Sessions**, **Hydration**, and a **Quick-Bullet → Deep-Detail Daily Journal**.

## Non-Negotiable Product Rules
1. **100% Real Data Only — Zero Simulations:** Delete all demo/mock telemetry (`src/lib/demo-data.ts`, `demo_mode`), all browser Web Bluetooth / simulated HR code (`src/lib/whoop/ble.ts`, `src/lib/whoop/coach.ts`, `GO LIVE HR`, `Sim HR`), and live rest-coach gimmicks. Display strictly real data from the latest WHOOP cloud sync (with clear *"Last synced"* timestamps and calm empty states before first sync).
2. **Hands-Off Hologram:** Do **not** redesign, expand, or spend time on the 3D hologram. Leave a clean, quiet mount container on `Home` so custom hologram concepts can be dropped in later without fighting complex code.
3. **Clean Terminology:** Remove all `"Room-Gym"` wording; use `Workout`, `WHOOP Workouts`, `Training Log`, `Session Log`.
4. **Login Greeting:** On `/login`, do **not** show `"MalexOS"` as the main heading — greet cleanly with **`Welcome, Alex`**.
5. **Public Open-Source Security:** Zero secrets, tokens, or personal emails in Git. Every Supabase table in `public` enforces strict per-user RLS (`TO authenticated`, `(select auth.uid()) = user_id`) with **0 Supabase Security Advisor warnings**.

---

## Locked UI Architecture (`docs/DESIGN.md` — Monochrome Obsidian)

| Route | Nav | Design Basis | Purpose & Key Behavior |
|---|---|---|---|
| `/login` | — | **Login V1** (Centered Obsidian Vault) | Heading `"Welcome, Alex"`, Sign In / Claim Owner Account, Privacy link. |
| `/` | `Home` | **Home A2** (Recovery Aura) | Floating top pill nav (`Home · Workout · Journal · Charts` + WHOOP Sync dot + Settings gear `⚙`). Quiet center hologram mount with subtle recovery aura; essential WHOOP vitals (Recovery %, HRV, RHR, Sleep, Strain); 1-tap Hydration (`+250ml` / `+500ml`); instant **Quick Note (`- quick note` for today)** & **Quick Study Log** trigger. |
| `/workout` | `Workout` | **Workout V1** (WHOOP Feed + Split) | Clean 2-column split: **Left** = Synced **WHOOP Workouts** (sport, Morning/Afternoon/Evening/Night badge, strain, avg/max HR, kJ, 5-zone HR bar); **Right** = Clean **Training Log** (Pull-Ups, Hanging Abs, Dips, Weighted Squats, Dumbbells, custom exercises, saved templates, last-session ghost reps, auto-PR badges). |
| `/journal` | `Journal` | **Journal V1** (Editorial Two-Column Archive) | **Day-Centric Personal Log:** Left = chronological date archive (each day shows date, Recovery dot + Sleep hours, bullet count, study minutes, workout indicator); Right = **Inside-the-Day Workspace**: (1) that date's WHOOP Sleep/Recovery/Strain/Workouts strip, (2) **Quick Bullets → Deep Rewrite** (append `- quick note` to any date in 2s, click inside the day later to expand/rewrite into rich markdown), (3) **Study Sessions** for that day (subject, topic, duration, time-of-day, focus 1–5), (4) day rating, mood, energy, focus & tags. |
| `/charts` | `Charts` | **Charts V2** (Precision 2×2 Analytical Matrix) | Pure long-term analytics (`14D / 30D / 90D` toggle): (1) Recovery & Strain + Acute:Chronic Load Ratio, (2) HRV & RHR vs. **30-Day Rolling Personal Baseline**, (3) Sleep Architecture & Cumulative Sleep Debt, (4) **Personal Correlations & Insights Engine** (Morning vs. Afternoon vs. Night workout impact on next-day Recovery/Sleep; Sleep → Study Focus & Day Rating; Hydration → Recovery/RHR; PR Hall of Fame). |
| `/settings` | Gear (`⚙`) | **Settings V2** (Modular Preferences Grid) | Left section index (`WHOOP Sync`, `Profile & Goals`, `Exercises & Data`, `Account`) + Right panels: WHOOP OAuth Connect/Reconnect, **90-Day Paginated History Backfill + Sync Now**, Water Goal, Body Measurements (auto-synced from WHOOP), Manage Custom Exercises & Templates, JSON/CSV Data Export, Privacy Policy, Sign Out. |
| `/privacy` | — | Monochrome Obsidian | Clean restyle matching `docs/DESIGN.md`. |

*(Add clean `308` redirects from legacy `/workouts`, `/notes`, `/telemetry` to `/workout`, `/journal`, `/charts`.)*

---

## Backend & Long-Term Data Architecture

### 1. Postgres Migration (`supabase/migrations/20261229000003_personal_os_core.sql`)
- **Expand `whoop_daily_metrics`:** add `sleep_cycles`, `sleep_disturbances`, `total_in_bed_min`, `sleep_need_baseline_min`, `sleep_need_strain_min`, `step_count`, `user_calibrating`, `sleep_start`, `sleep_end`, `timezone_offset`.
- **Expand `whoop_workouts`:** add `sport_id`, `timezone_offset`, `time_of_day` (`morning|afternoon|evening|night`), `duration_min`, `distance_meter`, `percent_recorded`.
- **Create `daily_entries` (`unique (user_id, day_date)`):** `quick_notes jsonb` (`[{ id, text, created_at }]`), `journal_markdown text`, `day_rating int (1..5)`, `mood text`, `energy_level int (1..5)`, `focus_level int (1..5)`, `tags text[]`, `pinned boolean`, `updated_at timestamptz`. Migrate any existing `personal_notes` into `daily_entries`.
- **Create `study_sessions`:** `day_date date`, `subject text`, `topic text`, `duration_min int`, `started_at timestamptz`, `time_of_day text`, `focus_rating int (1..5)`, `notes text`, `created_at timestamptz`.
- Enforce strict RLS (`TO authenticated`, `(select auth.uid()) = user_id`) + composite `(user_id, day_date)` indexes on all new tables.

### 2. Upgraded WHOOP API v2 Sync Engine (`src/lib/whoop/client.ts`)
- **Paginated 90-Day Backfill (`next_token`):** Pull full history up to 90 days across `/v2/cycle`, `/v2/recovery`, `/v2/activity/sleep`, `/v2/activity/workout`, `/v2/user/profile/basic`, and `/v2/user/measurement/body`, respecting `X-RateLimit-Remaining`.
- **Timezone-Accurate Day & Time-of-Day Bucketing:** Compute local calendar `day_date` and `morning (<12) / afternoon (12-17) / evening (17-20) / night (>=20)` from WHOOP's `timezone_offset`.
- **Smart Stale-While-Revalidate Auto-Sync:** When owner loads the app and `last_synced_at` is > 30 minutes old, automatically run a lightweight incremental sync (last 3 days) without spamming WHOOP rate limits.

### 3. Long-Term Personal Intelligence Engine (`src/lib/analytics/insights.ts`)
Strictly computed from real Postgres history across `14D / 30D / 90D` (with honest `n = X days` sample counts and graceful "Need more synced days" states — never fabricated):
- **Workout Timing Analysis:** Morning vs. Afternoon vs. Evening vs. Night workouts → next-day Recovery %, that night's Deep+REM sleep & Sleep Efficiency %, HRV/RHR delta, and next-day Journal rating.
- **Sleep → Study & Cognitive Output:** Sleep duration / Deep+REM / Sleep Debt vs. `study_sessions` total minutes, average `focus_rating`, best time-of-day to study, and `daily_entries.day_rating`.
- **30-Day Rolling Personal Baselines:** Current HRV, RHR, Sleep Duration, and Respiratory Rate vs. rolling 30-day baseline deltas.
- **Acute:Chronic Training Load Ratio (7d / 28d Strain):** Optimal build vs. recovery vs. overreaching indicator.
- **Hydration Correlation:** High-hydration days (`>= 90%` goal) vs. under-hydrated days against next-day Recovery % and RHR.

### 4. Clean API Surface
- `GET /api/os?range=30` — Single parallel-fetched OS payload (WHOOP sync status, history window, workouts, strength sessions/templates/exercises/PRs/ghosts, hydration, daily entries, study sessions, long-term insights).
- `GET / POST / PATCH / DELETE /api/journal` — Instant `append_bullet` for any `day_date`, bullet-to-prose rewrite, full day markdown save, mood/rating/tag updates.
- `GET / POST / DELETE /api/study` — Log and manage study sessions per `day_date`.
- `POST /api/whoop/sync?mode=incremental|backfill` — Incremental or 90-day paginated WHOOP v2 sync.
- `GET /api/export?format=json|csv` — Full personal data backup (excluding OAuth tokens).
- Keep hardened `/api/whoop/connect`, `/api/whoop/callback`, `/api/whoop/webhook`, `/api/workouts`, `/api/templates`, `/api/exercises`, `/api/hydration`, `/api/profile`, `/api/auth/setup`.

---

## Execution Strategy (Architect + Max-Effort Grok Build)
1. **Phase 1 (Architect):** Apply Migration #3 on Supabase → verify 0 Security Advisor warnings → regenerate `src/types/database.ts` → delete demo/BLE files → build WHOOP 90-day paginated sync + `insights.ts` + upgraded API routes.
2. **Phase 2 (Parallel Max-Effort Grok Build):** Export the 6 winning Stitch HTML files locally into `.local/stitch/` → dispatch 3 non-overlapping parallel Grok Build runs (`grok --prompt-file ... --reasoning-effort high --always-approve --sandbox enabled`) to build:
   - Sprint 1: `DESIGN.md` theme (`layout.tsx`, `globals.css`), floating pill `AppShell.tsx`, `/login` (`Welcome, Alex`), `/privacy`, `/` (`Home A2`).
   - Sprint 2: `/workout` (`Workout V1`, no `"Room-Gym"`) & `/journal` (`Journal V1` day-centric quick-bullets → detail + Study Sessions).
   - Sprint 3: `/charts` (`Charts V2` 2×2 matrix + long-term insights) & `/settings` (`Settings V2` modular preferences + 90-day backfill + JSON/CSV export).
3. **Phase 3 (Architect QA & Ship):** Review Stitch fidelity & Modern Web Guidance accessibility → `pnpm lint` (0 errors) → `pnpm build` (0 TS errors) → zero-secret Git diff audit → push to GitHub → deploy live to Vercel (`malex-os.vercel.app` & `vitalis-hud.vercel.app`) → verify all routes & auth/webhook gates live.
