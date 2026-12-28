'use client';

import Link from 'next/link';
import { FormEvent, useMemo, useState } from 'react';
import { HudShell } from '@/components/HudShell';
import { BodyHologram3D } from '@/components/BodyHologram3D';
import { useVitalis } from '@/components/VitalisProvider';
import { HABIT_DEFINITIONS, MUSCLE_LABELS, ROOM_GYM_EXERCISES, getRecoveryZone } from '@/lib/gym/catalog';
import type { ActivityDayCell, MalexLevelInfo, MuscleGroup, MuscleReadiness, RecoveryZone } from '@/types/vitalis';

const MUSCLE_ORDER: MuscleGroup[] = ['chest', 'back', 'shoulders', 'arms', 'core', 'legs'];
const QUICK_MOODS = ['Locked In', 'Energized', 'Calm', 'Tired', 'Grateful'] as const;

const ZONE_COPY: Record<RecoveryZone, { label: string; badge: string; text: string }> = {
  green: {
    label: 'Green · Primed',
    badge: 'bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/40',
    text: 'text-emerald-300',
  },
  yellow: {
    label: 'Yellow · Moderate',
    badge: 'bg-amber-400/15 text-amber-200 ring-1 ring-amber-400/40',
    text: 'text-amber-200',
  },
  red: {
    label: 'Red · Recover',
    badge: 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-400/40',
    text: 'text-rose-300',
  },
};

const MISSION_TIER: Record<
  'push-pr' | 'steady-build' | 'active-recovery',
  { label: string; className: string }
> = {
  'push-pr': { label: 'Push PR', className: 'bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/35' },
  'steady-build': { label: 'Steady Build', className: 'bg-amber-400/15 text-amber-200 ring-1 ring-amber-400/35' },
  'active-recovery': { label: 'Active Recovery', className: 'bg-sky-400/15 text-sky-200 ring-1 ring-sky-400/35' },
};

function formatSleepDuration(totalMin: number | null | undefined): string {
  if (totalMin == null || !Number.isFinite(totalMin)) return '—';
  const hours = Math.floor(totalMin / 60);
  const minutes = Math.round(totalMin % 60);
  return `${hours}h ${minutes}m`;
}

function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toFixed(digits);
}

function statusTone(status: MuscleReadiness['status']): string {
  if (status === 'fresh') return 'bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/30';
  if (status === 'recovering') return 'bg-amber-400/15 text-amber-200 ring-1 ring-amber-400/30';
  return 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-400/30';
}

function statusLabel(status: MuscleReadiness['status']): string {
  if (status === 'fresh') return 'Fresh';
  if (status === 'recovering') return 'Recovering';
  return 'Fatigued';
}

function Sparkline({ values }: { values: number[] }) {
  const width = 220;
  const height = 48;
  const points = useMemo(() => {
    if (values.length === 0) return '';
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = Math.max(8, max - min);
    return values
      .map((bpm, index) => {
        const x = values.length === 1 ? width / 2 : (index / (values.length - 1)) * width;
        const y = height - ((bpm - min) / span) * (height - 8) - 4;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [values]);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-12 w-full"
      role="img"
      aria-label="Live heart-rate waveform"
    >
      <defs>
        <linearGradient id="ble-spark" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#34d399" stopOpacity="0.95" />
        </linearGradient>
      </defs>
      {points ? (
        <polyline
          fill="none"
          stroke="url(#ble-spark)"
          strokeWidth="2.4"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={points}
        />
      ) : (
        <text x="8" y="28" fill="#64748b" fontSize="11">
          Awaiting BLE samples…
        </text>
      )}
    </svg>
  );
}

function heatmapTone(score: number): string {
  if (score >= 4) return 'bg-emerald-300 shadow-[0_0_10px_rgba(52,211,153,0.55)]';
  if (score === 3) return 'bg-emerald-400/80';
  if (score === 2) return 'bg-cyan-400/70';
  if (score === 1) return 'bg-cyan-700/80';
  return 'bg-white/10';
}

function heatmapTooltip(cell: ActivityDayCell): string {
  return `${cell.date} · ${cell.workouts} workout${cell.workouts === 1 ? '' : 's'} · ${cell.notes} note${cell.notes === 1 ? '' : 's'} · ${cell.habitsDone} habit${cell.habitsDone === 1 ? '' : 's'} · hydration ${cell.hydrationHit ? 'hit' : 'open'}`;
}

function OperatorRankBar({
  levelInfo,
  heatmap,
}: {
  levelInfo: MalexLevelInfo;
  heatmap: ActivityDayCell[];
}) {
  return (
    <section
      className="rounded-2xl border border-emerald-400/20 bg-[linear-gradient(135deg,rgba(16,185,129,0.12),rgba(34,211,238,0.06),rgba(255,255,255,0.02))] p-4"
      aria-label="Operator rank and 28-day consistency"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-[220px]">
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-emerald-200/80">
            Operator Rank
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <p className="font-mono text-3xl font-semibold text-white">
              LVL {levelInfo.level}
            </p>
            <p className="pb-1 text-sm text-emerald-100">{levelInfo.rankTitle}</p>
          </div>
          <p className="mt-1 font-mono text-xs text-slate-400">
            {levelInfo.totalXp.toLocaleString()} XP · {levelInfo.xpIntoLevel}/{levelInfo.xpForNextLevel} to next
          </p>
          <div
            className="mt-3 h-2.5 overflow-hidden rounded-full bg-white/10"
            role="meter"
            aria-label="XP progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={levelInfo.progressPct}
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-300 via-emerald-300 to-emerald-400 shadow-[0_0_18px_rgba(52,211,153,0.55)]"
              style={{ width: `${Math.min(100, Math.max(0, levelInfo.progressPct))}%` }}
            />
          </div>
        </div>
        <div className="flex-1">
          <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.24em] text-cyan-200/80">
            28-Day Consistency
          </p>
          <div className="grid grid-cols-7 gap-1.5 sm:grid-cols-[repeat(14,minmax(0,1fr))] lg:grid-cols-[repeat(28,minmax(0,1fr))]">
            {heatmap.map((cell) => (
              <span key={cell.date} className="group relative">
                <span
                  className={`block h-4 w-full rounded-[4px] ${heatmapTone(cell.score)}`}
                  title={heatmapTooltip(cell)}
                />
                <span className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1/2 z-20 hidden w-52 -translate-x-1/2 rounded-xl border border-white/10 bg-[#070b14]/95 p-2 text-[11px] leading-4 text-slate-200 shadow-xl group-hover:block group-focus-within:block">
                  {heatmapTooltip(cell)}
                </span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function HudSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-live="polite">
      <p className="sr-only">Loading biometric command center</p>
      <div className="h-16 animate-pulse rounded-2xl border border-cyan-400/10 bg-cyan-400/5" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,1.15fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <div className="h-56 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
          <div className="h-44 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
          <div className="h-52 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
        </div>
        <div className="space-y-4">
          <div className="h-[540px] animate-pulse rounded-3xl border border-cyan-400/15 bg-[radial-gradient(circle_at_center,rgba(34,211,238,0.12),transparent_62%)]" />
          <div className="h-28 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
        </div>
        <div className="space-y-4">
          <div className="h-72 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
          <div className="h-56 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
          <div className="h-40 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
        </div>
      </div>
    </div>
  );
}

export default function HomePage() {
  const {
    data,
    loading,
    error,
    selectedMuscle,
    setSelectedMuscle,
    refresh,
    logHydration,
    undoHydration,
    toggleHabit,
    updateManifesto,
    ble,
  } = useVitalis();

  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteMood, setNoteMood] = useState<(typeof QUICK_MOODS)[number] | null>(null);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteMessage, setNoteMessage] = useState<string | null>(null);
  const [hydrating, setHydrating] = useState(false);
  const [habitBusy, setHabitBusy] = useState<string | null>(null);
  const [manifestoEditing, setManifestoEditing] = useState(false);
  const [manifestoDraft, setManifestoDraft] = useState('');
  const [manifestoSaving, setManifestoSaving] = useState(false);

  const today = data?.todayMetrics;
  const recoveryScore = today?.recovery_score ?? null;
  const sleepPerformance = today?.sleep_performance ?? null;
  const zone = getRecoveryZone(recoveryScore);
  const zoneUi = ZONE_COPY[zone];
  const bpm = ble.liveBpm ?? today?.resting_heart_rate ?? 54;
  const hydrationRatio =
    data && data.hydration.effectiveGoalMl > 0
      ? Math.min(1.25, data.hydration.todayMl / data.hydration.effectiveGoalMl)
      : 0;

  const selectedReadiness = selectedMuscle && data ? data.muscleReadiness[selectedMuscle] : null;
  const matchingExercises = selectedMuscle
    ? ROOM_GYM_EXERCISES.filter(
        (exercise) =>
          exercise.primaryMuscle === selectedMuscle || exercise.secondaryMuscles.includes(selectedMuscle),
      )
    : [];

  const deep = today?.deep_min ?? 0;
  const rem = today?.rem_min ?? 0;
  const light = today?.light_min ?? 0;
  const awake = today?.awake_min ?? 0;
  const sleepTotal = Math.max(1, deep + rem + light + awake);
  const strain = today?.strain ?? 0;
  const strainPct = Math.min(100, Math.max(0, (strain / 21) * 100));
  const tankPct = Math.min(100, Math.round(hydrationRatio * 100));

  async function handleHydration(amountMl: number, drinkType: 'water' | 'electrolytes') {
    setHydrating(true);
    try {
      await logHydration(amountMl, drinkType);
    } finally {
      setHydrating(false);
    }
  }

  async function handleHabitToggle(habitKey: string) {
    setHabitBusy(habitKey);
    try {
      await toggleHabit(habitKey);
    } finally {
      setHabitBusy(null);
    }
  }

  async function handleManifestoSave() {
    setManifestoSaving(true);
    try {
      await updateManifesto(manifestoDraft.trim());
      setManifestoEditing(false);
    } finally {
      setManifestoSaving(false);
    }
  }

  async function handleNoteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data) return;
    setNoteSaving(true);
    setNoteMessage(null);
    try {
      const res = await fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: noteTitle.trim(),
          content: noteBody.trim(),
          mood: noteMood,
          recovery_snapshot: today?.recovery_score ?? null,
          sleep_snapshot: today?.sleep_performance ?? null,
          hydration_snapshot_ml: data.hydration.todayMl,
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || 'Unable to save note');
      }
      setNoteTitle('');
      setNoteBody('');
      setNoteMood(null);
      setNoteMessage('Self-note stamped with today’s biometrics.');
      await refresh();
    } catch (err) {
      setNoteMessage(err instanceof Error ? err.message : 'Unable to save note');
    } finally {
      setNoteSaving(false);
    }
  }

  return (
    <HudShell>
      <div className="text-slate-100">
          {loading ? (
            <HudSkeleton />
          ) : error && !data ? (
            <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-6" role="alert">
              <h1 className="text-lg font-semibold text-rose-100">Telemetry uplink failed</h1>
              <p className="mt-2 text-sm text-rose-200/80">{error}</p>
            </div>
          ) : !data ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
              <h1 className="text-lg font-semibold">Session locked</h1>
              <p className="mt-2 text-sm text-slate-400">Sign in to open the MalexOS command center.</p>
            </div>
          ) : (
            <div className="space-y-5">
              <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-[0.28em] text-cyan-300/80">
                    MalexOS // Bio-Command
                  </p>
                  <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                    {data.profile.display_name}&apos;s Personal Bio-OS
                  </h1>
                </div>
                <p className="font-mono text-xs text-slate-400">
                  Live BPM source · {ble.connected ? ble.deviceName || 'WHOOP BLE' : 'Resting heart rate'}
                </p>
              </header>

              <OperatorRankBar levelInfo={data.levelInfo} heatmap={data.activityHeatmap} />

              <section
                className="rounded-2xl border border-white/10 bg-white/[0.035] p-4"
                aria-label="Daily micro-habits"
              >
                <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-slate-400">
                  Daily Micro-Habits
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {HABIT_DEFINITIONS.map((habit) => {
                    const done = data.habits.todayKeys.includes(habit.key);
                    const streak = data.habits.streaks[habit.key] ?? 0;
                    return (
                      <button
                        key={habit.key}
                        type="button"
                        aria-pressed={done}
                        disabled={habitBusy === habit.key}
                        onClick={() => void handleHabitToggle(habit.key)}
                        className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border px-3 py-2 text-xs transition disabled:opacity-60 ${
                          done
                            ? 'border-emerald-300/60 bg-emerald-400/15 text-emerald-100 shadow-[0_0_16px_rgba(16,185,129,0.22)]'
                            : 'border-white/10 bg-black/20 text-slate-300 hover:border-cyan-400/40'
                        }`}
                      >
                        <span>{habit.shortLabel}</span>
                        {streak > 0 ? (
                          <span className="font-mono text-[10px] text-amber-200">🔥 {streak}</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section
                className="rounded-2xl border border-cyan-400/20 bg-white/[0.035] p-4"
                aria-label="Pinned daily manifesto"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-cyan-300/80">
                      Daily Manifesto
                    </p>
                    <p className="mt-1 text-xs text-slate-500">Your #1 focus for today</p>
                  </div>
                  {manifestoEditing ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={manifestoSaving}
                        onClick={() => void handleManifestoSave()}
                        className="rounded-full bg-cyan-300 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-200 disabled:opacity-50"
                      >
                        {manifestoSaving ? 'Saving…' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setManifestoEditing(false)}
                        className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/5"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setManifestoDraft(data.profile.manifesto);
                        setManifestoEditing(true);
                      }}
                      className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/5"
                    >
                      Edit
                    </button>
                  )}
                </div>
                {manifestoEditing ? (
                  <textarea
                    value={manifestoDraft}
                    onChange={(event) => setManifestoDraft(event.target.value)}
                    maxLength={280}
                    rows={3}
                    className="mt-3 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none ring-cyan-300/40 focus:ring-2"
                    placeholder="Write the one outcome that matters today."
                  />
                ) : (
                  <p className="mt-3 text-sm leading-6 text-slate-100">
                    {data.profile.manifesto.trim() || 'Pin a daily manifesto so MalexOS keeps your #1 focus in view.'}
                  </p>
                )}
              </section>

              {data.usingDemoTelemetry ? (
                <aside className="flex flex-col gap-3 rounded-2xl border border-cyan-400/20 bg-cyan-400/[0.06] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-medium text-cyan-100">Demo Biometrics are active</p>
                    <p className="mt-1 text-xs leading-5 text-cyan-100/70">
                      Link your WHOOP band for live recovery, sleep, and strain. Enable HR Broadcast in the
                      WHOOP app to stream live Bluetooth heart rate into this HUD.
                    </p>
                  </div>
                  <a
                    href="/api/whoop/connect"
                    className="inline-flex h-10 shrink-0 items-center justify-center rounded-full bg-cyan-300 px-4 text-sm font-semibold text-slate-950 shadow-[0_0_24px_rgba(34,211,238,0.35)] transition hover:bg-cyan-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200"
                  >
                    Link Your WHOOP Band
                  </a>
                </aside>
              ) : null}

              <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,1.15fr)_minmax(0,1fr)]">
                <section className="space-y-4" aria-label="Recovery and mission telemetry">
                  <article className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.035] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-slate-400">
                          WHOOP Recovery Core
                        </p>
                        <p className={`mt-2 font-mono text-5xl font-semibold tabular-nums ${zoneUi.text}`}>
                          {formatNumber(recoveryScore)}
                          <span className="ml-1 text-lg text-slate-500">%</span>
                        </p>
                      </div>
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${zoneUi.badge}`}>
                        {zoneUi.label}
                      </span>
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
                      <div className="rounded-xl bg-black/25 px-3 py-2">
                        <dt className="text-[10px] uppercase tracking-[0.18em] text-slate-500">HRV</dt>
                        <dd className="mt-1 font-mono text-slate-100">
                          {formatNumber(today?.hrv_rmssd_milli, 1)} <span className="text-slate-500">ms</span>
                        </dd>
                      </div>
                      <div className="rounded-xl bg-black/25 px-3 py-2">
                        <dt className="text-[10px] uppercase tracking-[0.18em] text-slate-500">RHR</dt>
                        <dd className="mt-1 font-mono text-slate-100">
                          {formatNumber(today?.resting_heart_rate)} <span className="text-slate-500">bpm</span>
                        </dd>
                      </div>
                      <div className="rounded-xl bg-black/25 px-3 py-2">
                        <dt className="text-[10px] uppercase tracking-[0.18em] text-slate-500">SpO₂</dt>
                        <dd className="mt-1 font-mono text-slate-100">
                          {formatNumber(today?.spo2_percentage, 1)} <span className="text-slate-500">%</span>
                        </dd>
                      </div>
                      <div className="rounded-xl bg-black/25 px-3 py-2">
                        <dt className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Skin Temp</dt>
                        <dd className="mt-1 font-mono text-slate-100">
                          {formatNumber(today?.skin_temp_celsius, 1)} <span className="text-slate-500">°C</span>
                        </dd>
                      </div>
                    </dl>
                    <div className="mt-4">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
                        <span>Day Strain</span>
                        <span className="font-mono text-slate-200">
                          {formatNumber(today?.strain, 1)} / 21
                        </span>
                      </div>
                      <div
                        className="h-2 overflow-hidden rounded-full bg-white/10"
                        role="meter"
                        aria-label="Day strain"
                        aria-valuemin={0}
                        aria-valuemax={21}
                        aria-valuenow={Number(strain.toFixed(1))}
                      >
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-emerald-400 to-amber-300"
                          style={{ width: `${strainPct}%` }}
                        />
                      </div>
                    </div>
                  </article>

                  <article className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-slate-400">
                          Sleep Architecture
                        </p>
                        <p className="mt-2 font-mono text-3xl font-semibold text-indigo-200">
                          {formatNumber(sleepPerformance)}
                          <span className="ml-1 text-base text-slate-500">%</span>
                        </p>
                      </div>
                      <p className="font-mono text-sm text-slate-300">
                        {formatSleepDuration(today?.sleep_duration_min)}
                      </p>
                    </div>
                    <div
                      className="mt-4 flex h-3 overflow-hidden rounded-full bg-white/10"
                      role="img"
                      aria-label={`Sleep stages: deep ${deep} minutes, REM ${rem} minutes, light ${light} minutes, awake ${awake} minutes`}
                    >
                      <span className="bg-indigo-500" style={{ width: `${(deep / sleepTotal) * 100}%` }} />
                      <span className="bg-violet-400" style={{ width: `${(rem / sleepTotal) * 100}%` }} />
                      <span className="bg-sky-400" style={{ width: `${(light / sleepTotal) * 100}%` }} />
                      <span className="bg-slate-500" style={{ width: `${(awake / sleepTotal) * 100}%` }} />
                    </div>
                    <ul className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-400">
                      <li>
                        <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-indigo-500" />
                        Deep {deep}m
                      </li>
                      <li>
                        <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-violet-400" />
                        REM {rem}m
                      </li>
                      <li>
                        <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-sky-400" />
                        Light {light}m
                      </li>
                      <li>
                        <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-slate-500" />
                        Awake {awake}m
                      </li>
                    </ul>
                    <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
                      <div className="rounded-xl bg-black/25 px-3 py-2">
                        <dt className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Sleep Debt</dt>
                        <dd className="mt-1 font-mono">{today?.sleep_debt_min ?? '—'} min</dd>
                      </div>
                      <div className="rounded-xl bg-black/25 px-3 py-2">
                        <dt className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Resp. Rate</dt>
                        <dd className="mt-1 font-mono">{formatNumber(today?.respiratory_rate, 1)} rpm</dd>
                      </div>
                    </dl>
                  </article>

                  <article className="rounded-2xl border border-emerald-400/20 bg-[linear-gradient(180deg,rgba(16,185,129,0.08),rgba(255,255,255,0.02))] p-4">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-emerald-200/80">
                        Adaptive Room-Gym Mission
                      </p>
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${MISSION_TIER[data.adaptiveMission.tier].className}`}
                      >
                        {MISSION_TIER[data.adaptiveMission.tier].label}
                      </span>
                    </div>
                    <h2 className="mt-3 text-lg font-semibold tracking-tight text-white">
                      {data.adaptiveMission.headline}
                    </h2>
                    <p className="mt-2 text-sm leading-6 text-slate-300">{data.adaptiveMission.subtitle}</p>
                    <ul className="mt-3 space-y-2">
                      {data.adaptiveMission.exercises.map((exercise) => (
                        <li
                          key={exercise.slug}
                          className="rounded-xl border border-white/5 bg-black/20 px-3 py-2 text-sm"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-slate-100">{exercise.name}</span>
                            <span className="font-mono text-xs text-emerald-200">
                              {exercise.sets} × {exercise.reps}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-400">{exercise.note}</p>
                        </li>
                      ))}
                    </ul>
                    <Link
                      href="/workouts?mission=1"
                      className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-full bg-emerald-400 text-sm font-semibold text-slate-950 shadow-[0_0_28px_rgba(52,211,153,0.35)] transition hover:bg-emerald-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-200"
                    >
                      Launch Mission →
                    </Link>
                  </article>
                </section>

                <section className="space-y-4" aria-label="Body hologram and muscle inspector">
                  <div className="relative overflow-hidden rounded-3xl border border-cyan-400/20 bg-[radial-gradient(circle_at_50%_20%,rgba(34,211,238,0.12),transparent_55%),#070b14] shadow-[0_0_80px_rgba(34,211,238,0.08)]">
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-300/70 to-transparent" />
                    <BodyHologram3D
                      recoveryScore={recoveryScore}
                      sleepPerformance={sleepPerformance}
                      bpm={bpm}
                      isLiveBpm={ble.connected}
                      liveZoneColor={ble.zone?.color}
                      hydrationRatio={hydrationRatio}
                      muscleReadiness={data.muscleReadiness}
                      selectedMuscle={selectedMuscle}
                      onSelectMuscle={setSelectedMuscle}
                      className="h-[420px] w-full lg:h-[540px]"
                    />
                  </div>

                  {selectedReadiness ? (
                    <article className="rounded-2xl border border-cyan-400/20 bg-white/[0.035] p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-cyan-300/80">
                            Selected Muscle Inspector
                          </p>
                          <h2 className="mt-1 text-xl font-semibold text-white">{selectedReadiness.label}</h2>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusTone(selectedReadiness.status)}`}
                        >
                          {statusLabel(selectedReadiness.status)}
                        </span>
                      </div>
                      <dl className="mt-4 grid grid-cols-3 gap-2 text-sm">
                        <div className="rounded-xl bg-black/25 px-3 py-2">
                          <dt className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Readiness</dt>
                          <dd className="mt-1 font-mono text-lg text-cyan-200">{selectedReadiness.readiness}%</dd>
                        </div>
                        <div className="rounded-xl bg-black/25 px-3 py-2">
                          <dt className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Hours since</dt>
                          <dd className="mt-1 font-mono text-lg text-slate-100">
                            {selectedReadiness.hoursSinceTrained ?? '—'}
                          </dd>
                        </div>
                        <div className="rounded-xl bg-black/25 px-3 py-2">
                          <dt className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Recent sets</dt>
                          <dd className="mt-1 font-mono text-lg text-slate-100">{selectedReadiness.recentSets}</dd>
                        </div>
                      </dl>
                      <ul className="mt-3 space-y-1.5">
                        {matchingExercises.map((exercise) => (
                          <li key={exercise.slug} className="text-sm text-slate-300">
                            <span className="text-slate-100">{exercise.name}</span>
                            <span className="text-slate-500"> · {exercise.equipmentLabel}</span>
                          </li>
                        ))}
                      </ul>
                      <div className="mt-4 flex gap-2">
                        <Link
                          href="/workouts"
                          className="inline-flex h-10 flex-1 items-center justify-center rounded-full bg-cyan-300 text-sm font-semibold text-slate-950 hover:bg-cyan-200"
                        >
                          Train this group
                        </Link>
                        <button
                          type="button"
                          onClick={() => setSelectedMuscle(null)}
                          className="h-10 rounded-full border border-white/15 px-4 text-sm text-slate-300 hover:bg-white/5"
                        >
                          Clear
                        </button>
                      </div>
                    </article>
                  ) : (
                    <article className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                      <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-slate-400">
                        Muscle Readiness Strip
                      </p>
                      <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {MUSCLE_ORDER.map((group) => {
                          const item = data.muscleReadiness[group];
                          return (
                            <li key={group}>
                              <button
                                type="button"
                                onClick={() => setSelectedMuscle(group)}
                                className="w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-left transition hover:border-cyan-400/40 hover:bg-cyan-400/5"
                              >
                                <span className="block text-xs text-slate-400">{MUSCLE_LABELS[group]}</span>
                                <span className="mt-1 block font-mono text-sm text-slate-100">
                                  {item.readiness}%
                                </span>
                                <span className="mt-1 block h-1 overflow-hidden rounded-full bg-white/10">
                                  <span
                                    className="block h-full rounded-full bg-gradient-to-r from-rose-400 via-amber-300 to-emerald-400"
                                    style={{ width: `${item.readiness}%` }}
                                  />
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </article>
                  )}

                  {ble.connected ? (
                    <article className="flex flex-col gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.06] p-4 sm:flex-row sm:items-center">
                      <div className="min-w-[120px]">
                        <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-emerald-200/80">
                          Live BLE
                        </p>
                        <p className="mt-1 font-mono text-3xl font-semibold tabular-nums text-white">
                          {ble.liveBpm ?? '—'}
                          <span className="ml-1 text-sm text-slate-400">bpm</span>
                        </p>
                        {ble.zone ? (
                          <span
                            className="mt-2 inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold text-slate-950"
                            style={{ backgroundColor: ble.zone.color }}
                          >
                            {ble.zone.label}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex-1">
                        <Sparkline values={ble.bpmHistory} />
                      </div>
                    </article>
                  ) : null}
                </section>

                <section className="space-y-4" aria-label="Hydration and notes">
                  <article className="rounded-2xl border border-cyan-400/20 bg-white/[0.035] p-4">
                    <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-cyan-300/80">
                      Hydration Command
                    </p>
                    <div className="mt-4 flex items-end gap-4">
                      <div
                        className="relative h-40 w-20 overflow-hidden rounded-[1.4rem] border border-cyan-300/30 bg-slate-950 shadow-[0_0_30px_rgba(34,211,238,0.18)]"
                        role="meter"
                        aria-label="Hydration progress"
                        aria-valuemin={0}
                        aria-valuemax={data.hydration.effectiveGoalMl}
                        aria-valuenow={data.hydration.todayMl}
                      >
                        <div
                          className="absolute inset-x-0 bottom-0 bg-[linear-gradient(180deg,rgba(103,232,249,0.95),rgba(8,145,178,0.85))] shadow-[0_0_24px_rgba(34,211,238,0.55)] transition-[height] duration-500"
                          style={{ height: `${tankPct}%` }}
                        />
                        <div className="absolute inset-0 bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.18),transparent)]" />
                      </div>
                      <div className="flex-1">
                        <p className="font-mono text-3xl font-semibold text-cyan-100">
                          {data.hydration.todayMl}
                          <span className="ml-1 text-sm text-slate-400">ml</span>
                        </p>
                        <p className="mt-1 text-sm text-slate-300">
                          Goal {data.hydration.effectiveGoalMl} ml
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          Base {data.hydration.baseGoalMl} ml
                          {data.hydration.strainBonusMl > 0
                            ? ` + strain bonus ${data.hydration.strainBonusMl} ml`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={hydrating}
                        onClick={() => void handleHydration(250, 'water')}
                        className="h-11 rounded-xl border border-cyan-400/25 bg-cyan-400/10 text-sm font-medium text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-50"
                      >
                        +250 ml
                      </button>
                      <button
                        type="button"
                        disabled={hydrating}
                        onClick={() => void handleHydration(500, 'water')}
                        className="h-11 rounded-xl border border-cyan-400/25 bg-cyan-400/10 text-sm font-medium text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-50"
                      >
                        +500 ml
                      </button>
                      <button
                        type="button"
                        disabled={hydrating}
                        onClick={() => void handleHydration(750, 'water')}
                        className="h-11 rounded-xl border border-cyan-400/25 bg-cyan-400/10 text-sm font-medium text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-50"
                      >
                        +750 ml
                      </button>
                      <button
                        type="button"
                        disabled={hydrating}
                        onClick={() => void handleHydration(500, 'electrolytes')}
                        className="h-11 rounded-xl border border-emerald-400/25 bg-emerald-400/10 text-sm font-medium text-emerald-100 hover:bg-emerald-400/20 disabled:opacity-50"
                      >
                        +500 ml Electrolytes
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={hydrating || data.hydration.logs.length === 0}
                      onClick={() => void undoHydration()}
                      className="mt-2 h-10 w-full rounded-xl border border-white/10 text-sm text-slate-300 hover:bg-white/5 disabled:opacity-40"
                    >
                      Undo last log
                    </button>
                    <ul className="mt-3 max-h-32 space-y-1.5 overflow-auto text-xs text-slate-400">
                      {data.hydration.logs.length === 0 ? (
                        <li>No drinks logged yet today.</li>
                      ) : (
                        data.hydration.logs.map((log) => (
                          <li key={log.id} className="flex justify-between rounded-lg bg-black/20 px-2 py-1.5">
                            <span className="capitalize text-slate-300">{log.drink_type}</span>
                            <span className="font-mono text-cyan-100">{log.amount_ml} ml</span>
                          </li>
                        ))
                      )}
                    </ul>
                  </article>

                  <article className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                    <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-slate-400">
                      Quick Self-Note
                    </p>
                    <form className="mt-3 space-y-3" onSubmit={(event) => void handleNoteSubmit(event)}>
                      <div>
                        <label htmlFor="hud-note-title" className="mb-1 block text-xs text-slate-400">
                          Title
                        </label>
                        <input
                          id="hud-note-title"
                          name="title"
                          required
                          maxLength={160}
                          value={noteTitle}
                          onChange={(event) => setNoteTitle(event.target.value)}
                          className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none ring-cyan-300/40 placeholder:text-slate-600 focus:ring-2"
                          placeholder="Morning check-in"
                        />
                      </div>
                      <div>
                        <label htmlFor="hud-note-body" className="mb-1 block text-xs text-slate-400">
                          Note
                        </label>
                        <textarea
                          id="hud-note-body"
                          name="content"
                          required
                          maxLength={10000}
                          rows={4}
                          value={noteBody}
                          onChange={(event) => setNoteBody(event.target.value)}
                          className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none ring-cyan-300/40 placeholder:text-slate-600 focus:ring-2"
                          placeholder="How does the body feel after last night’s sleep?"
                        />
                      </div>
                      <fieldset>
                        <legend className="mb-2 text-xs text-slate-400">Mood</legend>
                        <div className="flex flex-wrap gap-2">
                          {QUICK_MOODS.map((mood) => {
                            const active = noteMood === mood;
                            return (
                              <button
                                key={mood}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setNoteMood(active ? null : mood)}
                                className={`rounded-full px-3 py-1.5 text-xs ${
                                  active
                                    ? 'bg-cyan-300 text-slate-950'
                                    : 'border border-white/10 bg-black/20 text-slate-300 hover:border-cyan-400/40'
                                }`}
                              >
                                {mood}
                              </button>
                            );
                          })}
                        </div>
                      </fieldset>
                      <button
                        type="submit"
                        disabled={noteSaving}
                        className="h-11 w-full rounded-full bg-white text-sm font-semibold text-slate-950 hover:bg-slate-200 disabled:opacity-50"
                      >
                        {noteSaving ? 'Saving…' : 'Save note'}
                      </button>
                      {noteMessage ? (
                        <p className="text-xs text-slate-400" role="status">
                          {noteMessage}
                        </p>
                      ) : null}
                    </form>
                  </article>

                  <article className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                    <div className="flex items-center justify-between">
                      <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-slate-400">
                        Mind Vault
                      </p>
                      <Link href="/notes" className="text-xs text-cyan-300 hover:text-cyan-200">
                        Mind Vault →
                      </Link>
                    </div>
                    <ul className="mt-3 space-y-2">
                      {data.notes.slice(0, 3).length === 0 ? (
                        <li className="text-sm text-slate-500">No notes yet. Capture the first signal above.</li>
                      ) : (
                        data.notes.slice(0, 3).map((note) => (
                          <li key={note.id} className="rounded-xl border border-white/5 bg-black/20 p-3">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-sm font-medium text-white">{note.title}</p>
                              {note.pinned ? (
                                <span className="text-[10px] uppercase tracking-[0.16em] text-amber-200">
                                  Pinned
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-400">{note.content}</p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {note.recovery_snapshot != null ? (
                                <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-[10px] text-emerald-200">
                                  Rec {Math.round(note.recovery_snapshot)}%
                                </span>
                              ) : null}
                              {note.sleep_snapshot != null ? (
                                <span className="rounded-full bg-indigo-400/10 px-2 py-0.5 text-[10px] text-indigo-200">
                                  Sleep {Math.round(note.sleep_snapshot)}%
                                </span>
                              ) : null}
                              {note.hydration_snapshot_ml != null ? (
                                <span className="rounded-full bg-cyan-400/10 px-2 py-0.5 text-[10px] text-cyan-200">
                                  {note.hydration_snapshot_ml} ml
                                </span>
                              ) : null}
                            </div>
                          </li>
                        ))
                      )}
                    </ul>
                  </article>
                </section>
              </div>
            </div>
          )}
      </div>
    </HudShell>
  );
}
