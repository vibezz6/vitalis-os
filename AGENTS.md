# MalexOS — Shared Project Brief

Open-source personal biometric OS powered by **Next.js 16 (App Router + Tailwind v4)**, **Three.js**, **Supabase (Auth + Postgres + RLS)**, **WHOOP Developer API v2**, and **Web Bluetooth (`0x180D`)** live heart rate.

## Vibe & Product
- Dark sci-fi bio-OS aesthetic (obsidian surfaces, crisp telemetry typography, emerald/amber/crimson WHOOP recovery aura, cyan hydration & biometric accents).
- Centerpiece: Interactive rotatable **3D Body Hologram** (Three.js) reacting to Recovery color, live/resting heart rate pulse, sleep/cranial glow, hydration halo, and **muscle-readiness heatmap** driven by room-gym workouts.
- Room-Gym Equipment: **Weighted Squats**, **Pull-Up Machine (+ Hanging Abs)**, **Dip Machine**, and **Dumbbells**.
- Core modules: Bio-Command HUD (`/`), Room-Gym Workouts (`/workouts`), WHOOP Telemetry (`/telemetry`), Mind Vault (`/notes`), Password Lock (`/login`), and Privacy Policy (`/privacy`).
- Personal-OS extras: Operator Rank & XP, 28-day consistency heatmap, daily micro-habits, pinned manifesto, PR Hall of Fame, and live Bluetooth coach calibration.

## Only 3 Rules (Keep It Fast & Safe)
1. **Public GitHub Repo — Zero Secrets:** Never commit `.env*` (except `.env.example`), tokens, emails, or personal data.
2. **Keep Supabase RLS On:** Every table in `public` uses per-user RLS (`(select auth.uid()) = user_id`). Keep SQL migrations in `supabase/migrations/`.
3. **Keep Builds Clean:** Make sure `pnpm build` passes with zero TypeScript errors.
