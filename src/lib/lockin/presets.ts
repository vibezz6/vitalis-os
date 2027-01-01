import type { FocusKind, FocusMode, RecoveryZone } from '@/types/os';

export interface LockInPreset {
  key: string;
  label: string;
  kind: FocusKind;
  defaultMode: FocusMode;
  defaultPlannedMin: number | null;
  launchUrl?: string | null;
}

export interface LockInAppBreakdownEntry {
  app: string;
  domain: string | null;
  sec: number;
}

export const DEFAULT_LOCK_IN_PRESETS: readonly LockInPreset[] = [
  {
    key: 'malex-math',
    label: 'Malex Math',
    kind: 'study',
    defaultMode: 'stopwatch',
    defaultPlannedMin: 50,
    launchUrl: 'https://malex-app.vercel.app',
  },
  {
    key: 'khan-academy',
    label: 'Khan Academy',
    kind: 'study',
    defaultMode: 'stopwatch',
    defaultPlannedMin: 45,
    launchUrl: 'https://www.khanacademy.org',
  },
  {
    key: 'ged-prep',
    label: 'GED Prep',
    kind: 'study',
    defaultMode: 'countdown',
    defaultPlannedMin: 50,
    launchUrl: null,
  },
  {
    key: 'coding',
    label: 'Coding',
    kind: 'building',
    defaultMode: 'stopwatch',
    defaultPlannedMin: 60,
    launchUrl: null,
  },
  {
    key: 'reading',
    label: 'Reading',
    kind: 'reading',
    defaultMode: 'countdown',
    defaultPlannedMin: 30,
    launchUrl: null,
  },
  {
    key: 'trading-review',
    label: 'Trading Review',
    kind: 'deep_work',
    defaultMode: 'countdown',
    defaultPlannedMin: 45,
    launchUrl: null,
  },
] as const;

export function sanitizeLockInPresets(raw: unknown): LockInPreset[] {
  if (!Array.isArray(raw)) return [...DEFAULT_LOCK_IN_PRESETS];
  const valid: LockInPreset[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const key = typeof rec.key === 'string' ? rec.key.trim().slice(0, 48) : '';
    const label = typeof rec.label === 'string' ? rec.label.trim().slice(0, 60) : '';
    if (!key || !label || seen.has(key)) continue;
    const kind: FocusKind =
      rec.kind === 'study' ||
      rec.kind === 'deep_work' ||
      rec.kind === 'reading' ||
      rec.kind === 'building'
        ? rec.kind
        : 'study';
    const defaultMode: FocusMode =
      rec.defaultMode === 'stopwatch' ||
      rec.defaultMode === 'pomodoro' ||
      rec.defaultMode === 'countdown'
        ? rec.defaultMode
        : 'stopwatch';
    const planned =
      typeof rec.defaultPlannedMin === 'number' &&
      Number.isFinite(rec.defaultPlannedMin) &&
      rec.defaultPlannedMin >= 5 &&
      rec.defaultPlannedMin <= 240
        ? Math.round(rec.defaultPlannedMin)
        : null;
    const launchUrl =
      typeof rec.launchUrl === 'string' && /^https?:\/\//i.test(rec.launchUrl.trim())
        ? rec.launchUrl.trim().slice(0, 300)
        : null;
    seen.add(key);
    valid.push({ key, label, kind, defaultMode, defaultPlannedMin: planned, launchUrl });
    if (valid.length >= 16) break;
  }
  return valid.length > 0 ? valid : [...DEFAULT_LOCK_IN_PRESETS];
}

export interface LockInRecoveryGuidance {
  zone: RecoveryZone;
  headline: string;
  suggestedBlockMin: number;
  mathMode: 'push_new_concepts' | 'balanced_review_and_lesson' | 'light_fsrs_review';
}

export function computeLockInRecoveryGuidance(
  recoveryScore: number | null | undefined,
  dueMathReviews = 0,
): LockInRecoveryGuidance {
  if (recoveryScore == null || !Number.isFinite(recoveryScore)) {
    return {
      zone: 'unknown',
      headline:
        dueMathReviews > 0
          ? `${dueMathReviews} math reviews due — start with a steady 45m Lock-In`
          : 'Declare a focused Lock-In block when ready',
      suggestedBlockMin: 45,
      mathMode: 'balanced_review_and_lesson',
    };
  }
  if (recoveryScore >= 67) {
    return {
      zone: 'green',
      headline:
        dueMathReviews > 0
          ? `Green recovery (${Math.round(recoveryScore)}%) — clear ${dueMathReviews} reviews then push harder math concepts`
          : `Green recovery (${Math.round(recoveryScore)}%) — prime window for hard proofs & new tiers`,
      suggestedBlockMin: 60,
      mathMode: 'push_new_concepts',
    };
  }
  if (recoveryScore >= 34) {
    return {
      zone: 'amber',
      headline:
        dueMathReviews > 0
          ? `Amber recovery (${Math.round(recoveryScore)}%) — clear ${dueMathReviews} spaced reviews + 1 steady lesson`
          : `Amber recovery (${Math.round(recoveryScore)}%) — steady 45m blocks with deliberate breaks`,
      suggestedBlockMin: 45,
      mathMode: 'balanced_review_and_lesson',
    };
  }
  return {
    zone: 'red',
    headline:
      dueMathReviews > 0
        ? `Red recovery (${Math.round(recoveryScore)}%) — keep it light with ${dueMathReviews} FSRS reviews & protect sleep`
        : `Red recovery (${Math.round(recoveryScore)}%) — short 25m consolidation blocks only`,
    suggestedBlockMin: 25,
    mathMode: 'light_fsrs_review',
  };
}
