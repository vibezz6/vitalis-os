export const GUIDE_ASSET_SLUGS = [
  'home',
  'today-idle',
  'today-active',
  'today-complete',
  'today-mac-timeline',
  'mac-menubar-standard',
  'mac-menubar-active',
  'mac-menubar-simple',
  'mac-popover-now',
  'mac-popover-capture',
  'mac-popover-simple',
  'mac-menubar-rightclick',
  'mac-floating-bar',
  'mac-spotlight',
  'mac-spotlight-lockin',
  'charts-overview',
  'charts-consistency',
  'charts-deep',
  'charts-experiments',
  'journal',
  'workout',
  'settings-standard',
  'settings-simple',
] as const;

export type GuideAssetSlug = (typeof GUIDE_ASSET_SLUGS)[number];

const GUIDE_ASSET_SLUG_SET: ReadonlySet<string> = new Set(GUIDE_ASSET_SLUGS);

export function isGuideAssetSlug(value: string): value is GuideAssetSlug {
  return GUIDE_ASSET_SLUG_SET.has(value);
}

/**
 * Authenticated guide asset URL (intentionally extensionless so proxy.ts
 * always enforces Supabase session auth in addition to the route handler).
 */
export function guideAssetUrl(slug: GuideAssetSlug): string {
  return `/api/guides/asset/${slug}`;
}

export type GuideFigureLayout = 'wide' | 'compact' | 'menubar' | 'popover';

export interface GuideFigure {
  slug: GuideAssetSlug;
  title: string;
  caption: string;
  alt: string;
  layout: GuideFigureLayout;
}

export interface GuideExample {
  title: string;
  steps: string[];
}

export interface GuideChapter {
  id:
    | 'morning-start'
    | 'locking-in'
    | 'mac-menu-bar'
    | 'reading-charts'
    | 'simple-mode-night'
    | 'shortcuts';
  shortLabel: string;
  title: string;
  eyebrow: string;
  summary: string;
  example: GuideExample;
  tips: string[];
  figures: GuideFigure[];
}

export interface ShortcutRow {
  keys: string;
  surface: 'Mac Global' | 'Web App' | 'Spotlight HUD' | 'Floating Bar';
  action: string;
  whenToUse: string;
}

export const GUIDE_CHAPTERS: readonly GuideChapter[] = [
  {
    id: 'morning-start',
    shortLabel: 'Morning Start',
    title: 'Morning Check-In & WHOOP Pacing',
    eyebrow: 'Chapter 01 · Home',
    summary:
      'Open Home once in the morning to read your WHOOP recovery zone, set up to three wins for the day, and keep hydration pacing on autopilot.',
    example: {
      title: 'Example: 90-second morning start',
      steps: [
        'Glance at Readiness on Home: Green (67–100%) means push harder problems and full workout templates; Amber (34–66%) means steady pace; Red (0–33%) means protect sleep and stick to light review.',
        'Type 1 to 3 concrete wins into Today’s Top 3 (for example: "Finish 2 Malex Math sets", "GED Prep reading block", "Full Upper Body Split").',
        'Tap +1 Bottle as you finish water — or hit ⌘⇧B anywhere on your Mac — so your pace stays ahead of the expected curve.',
        'Click Start Lock-In right from Home to jump straight into your first deep block.',
      ],
    },
    tips: [
      'Click "Full WHOOP details" inside the Readiness card when you want HRV, RHR, SpO₂, and sleep efficiency without leaving Home.',
      'Journal stays one click away at the top right ("Open Journal →") and automatically stamps today’s recovery, sleep, and Lock-In minutes.',
    ],
    figures: [
      {
        slug: 'home',
        title: 'Home — Readiness, Top 3 & Water',
        caption: 'Your morning cockpit: WHOOP recovery tone on the left, Start Lock-In + Top 3 + hydration pace on the right.',
        alt: 'MalexOS Home screen showing 72% Green Primed Readiness, Today Top 3 priorities, Start Lock-In button, and Water 2 of 7 bottles.',
        layout: 'wide',
      },
      {
        slug: 'journal',
        title: 'Journal — Pure Daily Paper',
        caption: 'One calm sheet per day with automatic WHOOP recovery, sleep, and Lock-In context at the top.',
        alt: 'MalexOS Journal screen with automatic recovery, sleep, and Lock-In header and quick prompts.',
        layout: 'wide',
      },
      {
        slug: 'workout',
        title: 'Workout — Recovery-Aware Training',
        caption: 'Muscle-group readiness and built-in templates adapt their guidance to your Green, Amber, or Red recovery.',
        alt: 'MalexOS Workout page showing muscle-group readiness cards and built-in workout templates.',
        layout: 'wide',
      },
    ],
  },
  {
    id: 'locking-in',
    shortLabel: 'Locking In',
    title: 'Lock-In Studio, Floating Bar & Idle Guard',
    eyebrow: 'Chapter 02 · Lock-In',
    summary:
      'Pick a preset, choose Flow or a timed block, and let MalexOS sync your session to the Mac floating bar while automatically trimming idle time.',
    example: {
      title: 'Example: 45-minute Malex Math block',
      steps: [
        'On Lock-In (/today), choose a preset: Malex Math, Khan Academy, GED Prep, Coding, or Reading — then pick Flow (open-ended) or 25m / 45m / 60m.',
        'Click "Start & Open Malex Math" (or "Start Lock-In") to launch the Chronograph Ring and mirror the timer to the Top Floating Lock-In Bar.',
        'Work normally across apps. If you step away for 3 minutes, Idle Guard pauses and trims away idle time automatically so your stats stay honest.',
        'Press Finish (or End on the Floating Bar) to rate how it felt (1–5), jot one quick line, and click Save session — or Discard if it was a false start.',
        'Scroll down to Mac Today to inspect your live Deep / Comms / Drift timeline and top apps.',
      ],
    },
    tips: [
      'Toggle Darkroom in the top-right of the studio card when you want the ring on a quiet, zero-distraction canvas.',
      'Apple Focus + AirPods Pro 3 stay cleanly integrated through your macOS Focus shortcut — zero third-party audio clutter.',
    ],
    figures: [
      {
        slug: 'today-idle',
        title: 'Lock-In Studio — Presets & Goal Ring',
        caption: 'Choose a preset, pick Flow or a timed block, and see your daily 3h progress + Malex Math mastery side by side.',
        alt: 'MalexOS Lock-In Studio idle state with presets Malex Math, Khan Academy, GED Prep, Coding, Reading and Chronograph Ring.',
        layout: 'wide',
      },
      {
        slug: 'today-active',
        title: 'Active Chronograph Ring',
        caption: 'Live elapsed time with Pause, Snap note (⌘⇧R), and Finish — mirrored directly to the Mac floating bar.',
        alt: 'MalexOS Lock-In Studio during an active Malex Math session showing live timer and Pause, Snap note, and Finish controls.',
        layout: 'wide',
      },
      {
        slug: 'mac-floating-bar',
        title: 'Top Floating Lock-In Bar (macOS)',
        caption: 'Floats quietly at top-center above any window with live timer, Pause, Snap (⌘⇧R), and End.',
        alt: 'Native macOS Top Floating Lock-In Bar showing green indicator, Malex Math timer, Pause, Snap, and End.',
        layout: 'menubar',
      },
      {
        slug: 'today-complete',
        title: 'Session Complete Receipt',
        caption: 'Rate focus 1–5, add an optional one-line takeaway, and save cleanly — or discard test runs.',
        alt: 'MalexOS Session Complete modal dialog with elapsed time, 1 to 5 focus rating, quick note input, Discard, Keep going, and Save session buttons.',
        layout: 'wide',
      },
      {
        slug: 'today-mac-timeline',
        title: 'Mac Today Timeline & Today’s Top 3',
        caption: 'Automatic Deep / Comms / Drift activity blocks and top apps harvested from your Mac.',
        alt: 'MalexOS Mac Today timeline showing Deep work share, Best stretch, Switches per hour, and color-coded activity blocks.',
        layout: 'wide',
      },
    ],
  },
  {
    id: 'mac-menu-bar',
    shortLabel: 'Mac Menu Bar',
    title: 'Mac Menu Bar, Popover & Global Hotkeys',
    eyebrow: 'Chapter 03 · macOS Companion',
    summary:
      'Control MalexOS from any app without switching windows: read the live status pill, left-click for the 2-tab popover, right-click for instant actions, or hit ⌥Space.',
    example: {
      title: 'Example: Zero-window-switch capture while studying',
      steps: [
        'Glance at the top-right macOS menu bar: green/amber/red dot + recovery %, live Lock-In timer (when active), and water bottles (e.g. ● 72% · 00:28 · 2/7).',
        'Hit ⌘⇧R while reading a problem to snap a screen region with local OCR — save straight to Journal or Obsidian without leaving your browser.',
        'Hit ⌥Space to open the Spotlight HUD, press ⌘4 to jump straight to Focus presets, pick Khan Academy or GED Prep, and press Enter.',
        'Right-click the menu bar pill anytime to start Malex Math, GED Prep, +1 Water (⌘⇧B), Sleep Mode, or toggle Simple Mode.',
      ],
    },
    tips: [
      'Left-click the menu bar pill for the 2-tab Popover (Now for Lock-In / MITs / Hydration; Capture for Snap Region, Snap Window, and Scratchpad).',
      'Click "Bar" in the Popover footer whenever you want to toggle the Top Floating Lock-In Bar manually.',
    ],
    figures: [
      {
        slug: 'mac-menubar-standard',
        title: 'Menu Bar Pill — Idle',
        caption: 'Shows recovery color dot, WHOOP %, water bottles, and tracking state at a glance.',
        alt: 'macOS top menu bar showing MalexOS pill with green dot, 72%, 2/7 water, and paused indicator.',
        layout: 'menubar',
      },
      {
        slug: 'mac-menubar-active',
        title: 'Menu Bar Pill — Active Lock-In',
        caption: 'Live elapsed timer slots in next to your recovery score while a Lock-In session is running.',
        alt: 'macOS top menu bar showing MalexOS pill with live 00:28 timer alongside recovery and water count.',
        layout: 'menubar',
      },
      {
        slug: 'mac-popover-now',
        title: 'Menu Bar Popover — Now Tab',
        caption: 'Quick note/task/scratch bar, 1-click Lock-In presets, MITs, Hydration (+½ / +1 / Undo), and Snap shortcuts.',
        alt: 'MalexOS macOS menu bar popover on the Now tab showing quick capture, Lock-In presets, MITs, hydration controls, and Snap actions.',
        layout: 'popover',
      },
      {
        slug: 'mac-popover-capture',
        title: 'Menu Bar Popover — Capture Tab',
        caption: 'Trigger Snap Region (⌘⇧R) or Snap Window (⌘⇧V) with local OCR, open Recent Snaps, or append to Today’s Scratchpad.',
        alt: 'MalexOS macOS menu bar popover on the Capture tab showing Snap Region, Snap Window, Recent Snaps, and Today Scratchpad.',
        layout: 'popover',
      },
      {
        slug: 'mac-menubar-rightclick',
        title: 'Right-Click Quick Menu',
        caption: 'Fastest way to start Malex Math, GED Prep, 25m Focus, +1 Water, Sleep Mode, or Simple Mode.',
        alt: 'macOS context menu opened by right-clicking the MalexOS menu bar item.',
        layout: 'popover',
      },
      {
        slug: 'mac-spotlight',
        title: 'Spotlight HUD (⌥Space)',
        caption: 'Instant global capture bar for Note, Task, Link, Focus, Search, and Scratch — press Tab or ⌘1–⌘6 to switch modes.',
        alt: 'MalexOS Spotlight HUD floating over desktop in Note mode with mode tabs.',
        layout: 'compact',
      },
      {
        slug: 'mac-spotlight-lockin',
        title: 'Spotlight HUD — Focus Mode (⌘4)',
        caption: 'Launch any study preset with Stopwatch, 25m, or 50m directly from the keyboard.',
        alt: 'MalexOS Spotlight HUD in Focus mode showing preset pills Malex Math, Khan Academy, GED Prep, Coding, Reading and duration options.',
        layout: 'compact',
      },
    ],
  },
  {
    id: 'reading-charts',
    shortLabel: 'Reading Charts',
    title: 'Charts: Overview, Deep Dive & Experiments',
    eyebrow: 'Chapter 04 · Charts',
    summary:
      'Use Overview for the daily picture (Recovery, Sleep, Focus by Recovery, 91-day Consistency), Deep Dive for HRV/RHR trends, and Experiments to test personal routines.',
    example: {
      title: 'Example: Weekly Sunday review in 3 minutes',
      steps: [
        'Start on Charts → Overview (14D or 30D) and hover any day on Recovery & Strain or Sleep — both charts stay synced to the exact same date.',
        'Expand "Sleep need & timing details" under Sleep to see how sleep debt, efficiency, and bedtime window compare against your average need.',
        'Check Focus by Recovery to see how many minutes you average on Green vs Amber vs Red days, and toggle Recovery / Habits / Focus on the 91-day Consistency heatmap.',
        'Switch to Deep Dive for HRV & Resting HR calibration, or open Experiments (N-of-1 Lab) to log a 14-day protocol like earlier bedtime or morning sunlight.',
      ],
    },
    tips: [
      'Your 30-day rolling baselines and Strain Load unlock automatically after 14 synced days — no manual setup needed.',
      'N-of-1 Lab tracks your own before/during/after days as a personal log, keeping conclusions grounded in real numbers.',
    ],
    figures: [
      {
        slug: 'charts-overview',
        title: 'Charts — Overview (Vitals, Recovery & Sleep)',
        caption: 'Latest WHOOP snapshot across the top with synced Recovery & Strain and Sleep stage charts below.',
        alt: 'MalexOS Charts Overview showing Latest WHOOP snapshot, Recovery and Strain chart, and Sleep stages chart.',
        layout: 'wide',
      },
      {
        slug: 'charts-consistency',
        title: 'Focus by Recovery & 91-Day Consistency',
        caption: 'See how your Lock-In minutes correlate with WHOOP recovery zones and inspect a 91-day streak grid.',
        alt: 'MalexOS Charts showing Focus by Recovery breakdown and 91-day Consistency heatmap.',
        layout: 'wide',
      },
      {
        slug: 'charts-deep',
        title: 'Charts — Deep Dive (HRV & Resting HR)',
        caption: 'Baseline calibration bar plus synced HRV and Resting HR curves across 14D, 30D, or 90D.',
        alt: 'MalexOS Charts Deep Dive view showing baseline calibration progress and HRV and Resting HR trend lines.',
        layout: 'wide',
      },
      {
        slug: 'charts-experiments',
        title: 'Charts — Experiments (N-of-1 Lab)',
        caption: 'Run structured personal experiments and compare recovery, HRV, sleep, and focus around each protocol.',
        alt: 'MalexOS Experiments N-of-1 Lab view with New experiment button.',
        layout: 'wide',
      },
    ],
  },
  {
    id: 'simple-mode-night',
    shortLabel: 'Simple & Night',
    title: 'Simple Mode & Night Sanctuary',
    eyebrow: 'Chapter 05 · Calm Controls',
    summary:
      'Flip Simple Mode on whenever you want less on screen across the Web app, Menu Bar, and Popover — and use Night Sanctuary to wind down cleanly at night.',
    example: {
      title: 'Example: Heavy study week + clean night wind-down',
      steps: [
        'In Settings → Simple Mode (or right-click the Mac menu bar pill → Simple Mode), flip the switch ON.',
        'Watch the whole OS simplify immediately: the Menu Bar shrinks to just ● 72%, the Popover collapses into a tabless card (Malex Math, Khan Academy, Water +1), and the Web sidebar trims down to 4 essentials. Nothing is deleted.',
        'At night, click the moon icon in the bottom-left sidebar (or "Enter Sleep Mode" from the Mac menu bar) to launch Night Sanctuary — true-black OLED rest mode with near-zero GPU load.',
      ],
    },
    tips: [
      'Even in Simple Mode, every advanced tool (Charts, Commitments, Backups, and Guides) remains one click away via Settings or ⌘K.',
      'You can configure your Keep-Open Mac app whitelist and overnight defaults in Settings → Sleep, Lock-In & Bridges.',
    ],
    figures: [
      {
        slug: 'settings-standard',
        title: 'Settings — Calm Standard Mode',
        caption: 'Full sidebar navigation, 2-tab Mac popover (Now · Capture), and expandable WHOOP & insights views.',
        alt: 'MalexOS Settings page with Simple Mode OFF showing Calm Standard configuration.',
        layout: 'wide',
      },
      {
        slug: 'settings-simple',
        title: 'Settings — Simple Mode Active',
        caption: '4-item sidebar and collapsed advanced drawer so only daily essentials stay in front of you.',
        alt: 'MalexOS Settings page with Simple Mode ACTIVE and simplified 4-item sidebar.',
        layout: 'wide',
      },
      {
        slug: 'mac-menubar-simple',
        title: 'Menu Bar Pill — Simple Mode',
        caption: 'Trims the top bar down to just your recovery dot and percentage.',
        alt: 'macOS top menu bar in Simple Mode showing only green dot and 72%.',
        layout: 'menubar',
      },
      {
        slug: 'mac-popover-simple',
        title: 'Popover — Simple Mode Compact Card',
        caption: 'Tabless, compact card with recovery, sleep, top 2 Lock-In presets, and +1 Water.',
        alt: 'MalexOS macOS popover in Simple Mode showing compact recovery, sleep, Malex Math, Khan Academy, and Water +1.',
        layout: 'popover',
      },
    ],
  },
  {
    id: 'shortcuts',
    shortLabel: 'Shortcuts',
    title: 'Complete Keyboard Shortcuts Cheat Sheet',
    eyebrow: 'Chapter 06 · Reference',
    summary:
      'Every global macOS hotkey and Web shortcut in one scannable reference. Print it in your head once and MalexOS disappears into muscle memory.',
    example: {
      title: 'Example: Fastest 4-key daily loop',
      steps: [
        '⌥Space then ⌘4 → start a Lock-In block from anywhere on your Mac.',
        '⌘⇧R → snap a problem or slide with local OCR while studying.',
        '⌘⇧B → log +1 water bottle without switching apps.',
        '⌘K inside the web app → quick-capture a note, task, or jump to any view.',
      ],
    },
    tips: [
      'You can enable or disable individual global Mac hotkeys anytime in MalexOS Preferences (or Settings → MalexOS Desktop).',
    ],
    figures: [],
  },
] as const;

export const KEYBOARD_SHORTCUTS: readonly ShortcutRow[] = [
  {
    keys: '⌥ Space',
    surface: 'Mac Global',
    action: 'Open Spotlight HUD',
    whenToUse: 'Quick-capture a note, task, link, or start Focus from any app.',
  },
  {
    keys: '⌘ 1 – ⌘ 6',
    surface: 'Spotlight HUD',
    action: 'Switch mode (Note, Task, Link, Focus, Search, Scratch)',
    whenToUse: 'Jump straight to Focus presets (⌘4) or Search (⌘5) without Tab-cycling.',
  },
  {
    keys: 'Tab',
    surface: 'Spotlight HUD',
    action: 'Cycle capture modes',
    whenToUse: 'Step forward through Spotlight HUD tabs.',
  },
  {
    keys: '⌘ ⇧ R',
    surface: 'Mac Global',
    action: 'Snap Region (screenshot + local OCR)',
    whenToUse: 'Capture a math problem, diagram, or quote straight into Journal / Obsidian.',
  },
  {
    keys: '⌘ ⇧ V',
    surface: 'Mac Global',
    action: 'Snap Front Window (screenshot + local OCR)',
    whenToUse: 'Archive the full active window with a quick note.',
  },
  {
    keys: '⌘ ⇧ B',
    surface: 'Mac Global',
    action: 'Log +1 Water bottle',
    whenToUse: 'Track hydration mid-study without opening MalexOS.',
  },
  {
    keys: '⌘ K',
    surface: 'Web App',
    action: 'Open Quick Capture palette',
    whenToUse: 'Add a note, task, or link anywhere inside the web app.',
  },
  {
    keys: '⌘ R',
    surface: 'Web App',
    action: 'Reload live web view',
    whenToUse: 'Refresh the Mac app window after a new MalexOS deploy.',
  },
  {
    keys: 'Esc',
    surface: 'Spotlight HUD',
    action: 'Dismiss overlay / lightbox / popover',
    whenToUse: 'Return focus immediately to your previous window.',
  },
  {
    keys: 'Pause / Snap / End',
    surface: 'Floating Bar',
    action: 'Control active Lock-In session',
    whenToUse: 'Manage your live timer from the top-center Mac capsule.',
  },
] as const;
