---
name: "MalexOS — Monochrome Obsidian"
description: "A restrained, monochrome obsidian personal OS design system where stark white typography, razor-thin hairline borders, and deep obsidian surfaces reserve color exclusively for biological data."
---

## Overview

MalexOS is a calm, modern-futuristic personal health, workout, study, and journaling operating system synced with WHOOP cloud telemetry. It pairs deep obsidian surfaces and razor-thin 1px hairline borders with crisp geometric and neo-grotesque typography. Color is strictly withheld from chrome and navigation, appearing only as biological signal: WHOOP recovery green, amber, and red, sleep indigo, and hydration cyan.

## Colors

```yaml
colors:
  # Biological signals ONLY
  recovery-green: "#1FD66C"
  recovery-amber: "#F59E0B"
  recovery-red: "#EF4444"
  sleep-indigo: "#818CF8"
  water-cyan: "#22D3EE"

  # Dark Monochrome Obsidian surfaces
  background: "#0E0E0E"
  surface: "#141313"
  surface-container-lowest: "#0E0E0E"
  surface-container-low: "#1C1B1C"
  surface-container: "#201F20"
  surface-container-high: "#2B2A2A"
  surface-container-highest: "#353435"
  on-surface: "#E5E2E1"
  on-surface-variant: "#C8C5CB"
  on-surface-muted: "#9A9695"
  outline: "#47464B"
  outline-subtle: "#2A292D"
  outline-variant: "#47464B"
```

## Typography

- **Display / Headings & Hero Numerals:** `Alata` (`display-lg: 48px`, `headline-lg: 28px`, `headline-md: 20px`)
- **UI & Long-Form Journaling:** `Instrument Sans` (`title-md: 16px`, `body-lg: 16px`, `body-md: 14px`, `label-lg: 14px`, `label-sm: 12px`)
- **Tabular Telemetry, Weights, Timestamps & HR Zones:** `Source Code Pro` (`mono-lg: 20px`, `mono-sm: 12px`, always `tabular-nums`)

## Layout, Surfaces & Motion

- Centered floating top pill navigation (`Home`, `Today`, `Workout`, `Journal`, `Charts`) + top-right WHOOP Sync status & Settings gear icon (`⚙`). Life OS execution surfaces remain strictly monochrome; color is reserved exclusively for biological WHOOP, sleep, and water data.
- Hierarchy strictly via tonal obsidian steps (`#0E0E0E` → `#141313` → `#1C1B1C` → `#201F20`) + `1px` hairline borders (`#47464B`). No heavy drop shadows, no neon glow clutter.
- Radii: `8px` inputs/chips, `16px` cards/panels, `9999px` floating pill nav & status pills.
- Motion: crisp `100ms ease-out` state transitions, `220ms` panel transitions.
- Tone: quiet, precise, personal. Sentence case for labels/actions; zero motivational clichés or sci-fi fluff.
