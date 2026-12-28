# MalexOS // Personal Bio-OS

An open-source, self-hosted personal biometric operating system powered by **WHOOP Developer API v2**, **Web Bluetooth (`0x180D`) Live Heart Rate**, **Three.js 3D Body Hologram**, **Supabase (Auth + Postgres + RLS)**, and **Next.js 16 on Vercel**.

## Features

- **Interactive 3D Body Hologram (Three.js):** Rotatable holographic silhouette that reacts to your real biology — WHOOP Recovery aura (Green / Yellow / Red), real-time pulsing heart core synced to RHR or live Bluetooth BPM, cranial sleep restoration glow, hydration base ring, and interactive muscle-group readiness heatmap.
- **WHOOP Developer API v2 + Live Web Bluetooth Hybrid:**
  - Cloud sync via WHOOP OAuth 2.0 + HMAC-SHA256 verified v2 Webhooks (Recovery, HRV, RHR, SpO₂, Skin Temp, Sleep Stages, Sleep Debt, Respiratory Rate, Day Strain, and Workouts).
  - Real-time live heart rate directly from your WHOOP strap in Chrome/Edge via Web Bluetooth (`0x180D` Heart Rate Service + `0x2A37` measurement) when **HR Broadcast** is enabled in the WHOOP mobile app.
- **Room-Gym Workout Engine:** Custom exercise arsenal & progressive volume tracker built for home setups (Weighted Squats, Pull-Up Station + Hanging Abs, Dip Station, Dumbbells) with WHOOP Recovery-adaptive daily missions, live BLE HR rest timers, and automatic muscle fatigue updates on the 3D hologram.
- **Operator Rank, Habits & Manifesto:** Level/XP rank, 28-day consistency heatmap, 1-tap micro-habits, and a pinned daily focus manifesto.
- **Hydration Tracker:** 1-tap water & electrolyte logging whose daily target scales up automatically on high WHOOP Strain days.
- **Mind Vault:** Searchable personal journal where every note is automatically stamped with your current WHOOP Recovery, Sleep Performance, and Hydration context.
- **PR Hall of Fame & JSON Backup:** Personal records table plus a downloadable MalexOS JSON export.
- **Single-Owner Password Lock & Zero-Leak Architecture:** Supabase Auth locked to `ALLOWED_OWNER_EMAIL` + strict per-user Postgres Row Level Security (`RLS`) on every table.

## Quick Self-Hosting Guide

1. **Create a free Supabase project** and run [`supabase/migrations/20261228000001_initial_schema.sql`](supabase/migrations/20261228000001_initial_schema.sql) plus [`supabase/migrations/20261228000002_malexos_expansion.sql`](supabase/migrations/20261228000002_malexos_expansion.sql).
2. **Create a free WHOOP Developer App** at [developer.whoop.com](https://developer.whoop.com):
   - Privacy Policy URL: `https://<your-domain>/privacy`
   - Redirect URI: `https://<your-domain>/api/whoop/callback`
   - Webhook URL (v2): `https://<your-domain>/api/whoop/webhook`
   - Scopes: `read:recovery read:cycles read:sleep read:workout read:profile read:body_measurement offline`
3. **Copy `.env.example` → `.env.local`** and fill in your keys (never commit `.env.local`).
4. **Install & run locally:**
   ```bash
   pnpm install
   pnpm dev
   ```
5. **Deploy to Vercel** with the same environment variables configured in Vercel Project Settings.

## License

MIT
