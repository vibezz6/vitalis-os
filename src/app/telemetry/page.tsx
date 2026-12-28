'use client';

import { FormEvent, useMemo, useState } from 'react';
import { HudShell } from '@/components/HudShell';
import { useVitalis } from '@/components/VitalisProvider';
import { getRecoveryZone } from '@/lib/gym/catalog';
import type { Json } from '@/types/database';
import type { PersonalRecord, Profile, WhoopDailyMetric, WhoopWorkout } from '@/types/vitalis';

const ZONE_FILL = {
  green: '#34d399',
  yellow: '#fbbf24',
  red: '#fb7185',
} as const;

const HR_ZONE_COLORS = ['#64748b', '#38bdf8', '#10b981', '#f59e0b', '#f97316', '#ef4444'] as const;

interface ZoneSlice {
  zone: 0 | 1 | 2 | 3 | 4 | 5;
  milli: number;
}

function asRecord(value: Json): Record<string, Json | undefined> | null {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value;
  }
  return null;
}

function readMilli(record: Record<string, Json | undefined>, key: string): number {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function parseZoneDurations(value: Json): ZoneSlice[] {
  const record = asRecord(value);
  if (!record) {
    return [0, 1, 2, 3, 4, 5].map((zone) => ({ zone: zone as ZoneSlice['zone'], milli: 0 }));
  }
  return [
    { zone: 0, milli: readMilli(record, 'zone_zero_milli') },
    { zone: 1, milli: readMilli(record, 'zone_one_milli') },
    { zone: 2, milli: readMilli(record, 'zone_two_milli') },
    { zone: 3, milli: readMilli(record, 'zone_three_milli') },
    { zone: 4, milli: readMilli(record, 'zone_four_milli') },
    { zone: 5, milli: readMilli(record, 'zone_five_milli') },
  ];
}

function formatStamp(value: string | null): string {
  if (!value) return 'Never synced';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  return date.toLocaleString();
}

function chronological(history: WhoopDailyMetric[]): WhoopDailyMetric[] {
  return [...history].sort((a, b) => (a.day_date < b.day_date ? -1 : 1)).slice(-14);
}

function TelemetrySkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <p className="sr-only">Loading WHOOP telemetry</p>
      <div className="h-28 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
      <div className="h-64 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
      <div className="h-64 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
    </div>
  );
}

function RecoveryStrainChart({ days }: { days: WhoopDailyMetric[] }) {
  const width = 720;
  const height = 240;
  const pad = { top: 18, right: 36, bottom: 36, left: 36 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const maxStrain = 21;

  const strainPoints = days
    .map((day, index) => {
      const x = pad.left + (days.length <= 1 ? innerW / 2 : (index / (days.length - 1)) * innerW);
      const strain = day.strain ?? 0;
      const y = pad.top + innerH - (Math.min(maxStrain, strain) / maxStrain) * innerH;
      return `${x},${y}`;
    })
    .join(' ');

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label="14-day recovery and strain chart">
      <rect x="0" y="0" width={width} height={height} fill="transparent" />
      {[0, 25, 50, 75, 100].map((tick) => {
        const y = pad.top + innerH - (tick / 100) * innerH;
        return (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="rgba(148,163,184,0.12)" />
            <text x={8} y={y + 4} fill="#64748b" fontSize="10">
              {tick}
            </text>
          </g>
        );
      })}
      {days.map((day, index) => {
        const slot = innerW / Math.max(days.length, 1);
        const barW = Math.max(10, slot * 0.46);
        const x = pad.left + index * slot + (slot - barW) / 2;
        const recovery = day.recovery_score ?? 0;
        const barH = (Math.min(100, Math.max(0, recovery)) / 100) * innerH;
        const y = pad.top + innerH - barH;
        const zone = getRecoveryZone(day.recovery_score);
        return (
          <g key={day.id}>
            <rect x={x} y={y} width={barW} height={barH} rx="4" fill={ZONE_FILL[zone]} opacity="0.9" />
            <text x={x + barW / 2} y={height - 12} textAnchor="middle" fill="#64748b" fontSize="9">
              {day.day_date.slice(5)}
            </text>
          </g>
        );
      })}
      {strainPoints ? (
        <polyline fill="none" stroke="#67e8f9" strokeWidth="2.2" points={strainPoints} />
      ) : null}
      {days.map((day, index) => {
        const x = pad.left + (days.length <= 1 ? innerW / 2 : (index / (days.length - 1)) * innerW);
        const strain = day.strain ?? 0;
        const y = pad.top + innerH - (Math.min(maxStrain, strain) / maxStrain) * innerH;
        return <circle key={`${day.id}-strain`} cx={x} cy={y} r="3.2" fill="#67e8f9" />;
      })}
    </svg>
  );
}

function HrvRhrChart({ days }: { days: WhoopDailyMetric[] }) {
  const [active, setActive] = useState<number | null>(null);
  const width = 720;
  const height = 240;
  const pad = { top: 18, right: 40, bottom: 36, left: 40 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const hrvValues = days.map((day) => day.hrv_rmssd_milli ?? 0);
  const rhrValues = days.map((day) => day.resting_heart_rate ?? 0);
  const hrvMin = Math.min(...hrvValues, 40);
  const hrvMax = Math.max(...hrvValues, 80);
  const rhrMin = Math.min(...rhrValues, 40);
  const rhrMax = Math.max(...rhrValues, 70);

  function xAt(index: number): number {
    return pad.left + (days.length <= 1 ? innerW / 2 : (index / (days.length - 1)) * innerW);
  }
  function yHrv(value: number): number {
    const span = Math.max(1, hrvMax - hrvMin);
    return pad.top + innerH - ((value - hrvMin) / span) * innerH;
  }
  function yRhr(value: number): number {
    const span = Math.max(1, rhrMax - rhrMin);
    return pad.top + innerH - ((value - rhrMin) / span) * innerH;
  }

  const hrvPoints = days.map((day, index) => `${xAt(index)},${yHrv(day.hrv_rmssd_milli ?? 0)}`).join(' ');
  const rhrPoints = days.map((day, index) => `${xAt(index)},${yRhr(day.resting_heart_rate ?? 0)}`).join(' ');
  const readout = active != null ? days[active] : days[days.length - 1];

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-label="14-day HRV and resting heart rate trend"
      >
        {[0, 0.5, 1].map((tick) => {
          const y = pad.top + innerH * (1 - tick);
          return <line key={tick} x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="rgba(148,163,184,0.12)" />;
        })}
        {hrvPoints ? <polyline fill="none" stroke="#a78bfa" strokeWidth="2.2" points={hrvPoints} /> : null}
        {rhrPoints ? <polyline fill="none" stroke="#fb7185" strokeWidth="2.2" points={rhrPoints} /> : null}
        {days.map((day, index) => (
          <g key={day.id}>
            <circle cx={xAt(index)} cy={yHrv(day.hrv_rmssd_milli ?? 0)} r="3.4" fill="#a78bfa" />
            <circle cx={xAt(index)} cy={yRhr(day.resting_heart_rate ?? 0)} r="3.4" fill="#fb7185" />
            <rect
              x={xAt(index) - 14}
              y={pad.top}
              width="28"
              height={innerH}
              fill="transparent"
              tabIndex={0}
              role="button"
              aria-label={`${day.day_date}: HRV ${day.hrv_rmssd_milli ?? 'n/a'} ms, resting heart rate ${day.resting_heart_rate ?? 'n/a'} bpm`}
              onMouseEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
              onMouseLeave={() => setActive(null)}
              onBlur={() => setActive(null)}
            />
            <text x={xAt(index)} y={height - 12} textAnchor="middle" fill="#64748b" fontSize="9">
              {day.day_date.slice(5)}
            </text>
          </g>
        ))}
      </svg>
      <p className="mt-2 font-mono text-xs text-slate-300" aria-live="polite">
        {readout
          ? `${readout.day_date} · HRV ${readout.hrv_rmssd_milli?.toFixed(1) ?? '—'} ms · RHR ${readout.resting_heart_rate ?? '—'} bpm`
          : 'Hover or focus a day for the readout.'}
      </p>
    </div>
  );
}

function SleepStackChart({ days }: { days: WhoopDailyMetric[] }) {
  const width = 720;
  const height = 240;
  const pad = { top: 18, right: 16, bottom: 36, left: 36 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const maxMin = Math.max(
    1,
    ...days.map((day) => (day.deep_min ?? 0) + (day.rem_min ?? 0) + (day.light_min ?? 0)),
  );

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label="Sleep architecture across recent nights">
      {days.map((day, index) => {
        const slot = innerW / Math.max(days.length, 1);
        const barW = Math.max(12, slot * 0.5);
        const x = pad.left + index * slot + (slot - barW) / 2;
        const deep = day.deep_min ?? 0;
        const rem = day.rem_min ?? 0;
        const light = day.light_min ?? 0;
        const deepH = (deep / maxMin) * innerH;
        const remH = (rem / maxMin) * innerH;
        const lightH = (light / maxMin) * innerH;
        const base = pad.top + innerH;
        return (
          <g key={day.id}>
            <rect x={x} y={base - lightH - remH - deepH} width={barW} height={deepH} fill="#6366f1" />
            <rect x={x} y={base - lightH - remH} width={barW} height={remH} fill="#a78bfa" />
            <rect x={x} y={base - lightH} width={barW} height={lightH} rx="3" fill="#38bdf8" />
            <text x={x + barW / 2} y={height - 12} textAnchor="middle" fill="#64748b" fontSize="9">
              {day.day_date.slice(5)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function ZoneBar({ workout }: { workout: WhoopWorkout }) {
  const slices = parseZoneDurations(workout.zone_durations);
  const total = Math.max(
    1,
    slices.reduce((sum, slice) => sum + slice.milli, 0),
  );
  return (
    <div
      className="flex h-2.5 overflow-hidden rounded-full bg-white/10"
      role="img"
      aria-label="Heart rate zone distribution"
    >
      {slices.map((slice) => (
        <span
          key={slice.zone}
          title={`Zone ${slice.zone}`}
          style={{
            width: `${(slice.milli / total) * 100}%`,
            backgroundColor: HR_ZONE_COLORS[slice.zone],
          }}
        />
      ))}
    </div>
  );
}

function formatPrDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toLocaleDateString();
}

function PersonalRecordsTable({ records }: { records: PersonalRecord[] }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
      <h2 className="text-lg font-semibold text-white">Personal Records · Hall of Fame</h2>
      <div className="mt-4 overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-500">
            <tr>
              <th className="px-3 py-2 font-medium">Exercise</th>
              <th className="px-3 py-2 font-medium">Max Weight</th>
              <th className="px-3 py-2 font-medium">Max Reps</th>
              <th className="px-3 py-2 font-medium">Est. 1RM</th>
              <th className="px-3 py-2 font-medium">Best Set Volume</th>
              <th className="px-3 py-2 font-medium">Date</th>
            </tr>
          </thead>
          <tbody>
            {records.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-slate-500">
                  No personal records logged yet. Chase a PR in Room Gym.
                </td>
              </tr>
            ) : (
              records.map((record) => (
                <tr key={record.id} className="border-t border-white/5">
                  <td className="px-3 py-2 text-slate-100">{record.exercise_name}</td>
                  <td className="px-3 py-2 font-mono text-slate-200">{record.max_weight_lb} lb</td>
                  <td className="px-3 py-2 font-mono text-slate-200">{record.max_reps}</td>
                  <td className="px-3 py-2 font-mono text-emerald-200">{record.best_est_1rm}</td>
                  <td className="px-3 py-2 font-mono text-cyan-200">{record.best_set_volume}</td>
                  <td className="px-3 py-2 font-mono text-slate-400">{formatPrDate(record.achieved_at)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ProfileCalibrationForm({
  profile,
  onSaved,
}: {
  profile: Profile;
  onSaved: () => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [waterGoal, setWaterGoal] = useState(String(profile.daily_water_goal_ml));
  const [maxHr, setMaxHr] = useState(String(profile.max_hr));
  const [weightLb, setWeightLb] = useState(profile.weight_lb == null ? '' : String(profile.weight_lb));
  const [demoMode, setDemoMode] = useState(profile.demo_mode);
  const [restTargetPct, setRestTargetPct] = useState(profile.rest_target_pct);
  const [voiceCoachEnabled, setVoiceCoachEnabled] = useState(profile.voice_coach_enabled);
  const [audioChimeEnabled, setAudioChimeEnabled] = useState(profile.audio_chime_enabled);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const parsedMaxHr = Number(maxHr);
  const safeMaxHr = Number.isInteger(parsedMaxHr) && parsedMaxHr >= 120 && parsedMaxHr <= 230 ? parsedMaxHr : profile.max_hr;
  const targetRecoveryBpm = Math.round((safeMaxHr * restTargetPct) / 100);

  async function handleProfileSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    try {
      const parsedWater = Number(waterGoal);
      const nextMaxHr = Number(maxHr);
      const parsedWeight = weightLb.trim() === '' ? null : Number(weightLb);
      if (!Number.isInteger(parsedWater) || parsedWater < 1000 || parsedWater > 10000) {
        throw new Error('Daily water goal must be between 1000 and 10000 ml.');
      }
      if (!Number.isInteger(nextMaxHr) || nextMaxHr < 120 || nextMaxHr > 230) {
        throw new Error('Max heart rate must be between 120 and 230.');
      }
      if (parsedWeight != null && (!Number.isFinite(parsedWeight) || parsedWeight < 50 || parsedWeight > 600)) {
        throw new Error('Weight must be between 50 and 600 lb.');
      }
      if (!Number.isInteger(restTargetPct) || restTargetPct < 50 || restTargetPct > 85) {
        throw new Error('Rest target must be between 50% and 85% of max heart rate.');
      }

      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          display_name: displayName.trim(),
          daily_water_goal_ml: parsedWater,
          max_hr: nextMaxHr,
          weight_lb: parsedWeight,
          demo_mode: demoMode,
          rest_target_pct: restTargetPct,
          voice_coach_enabled: voiceCoachEnabled,
          audio_chime_enabled: audioChimeEnabled,
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || 'Unable to save profile');
      }
      await onSaved();
      setSaveMessage('Calibration saved.');
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : 'Unable to save profile');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-lg font-semibold text-white">Profile & Biometric Calibration</h2>
        <a
          href="/api/export"
          className="inline-flex h-10 items-center rounded-full border border-cyan-300/40 bg-cyan-400/10 px-4 text-xs font-medium text-cyan-100 hover:bg-cyan-400/20"
        >
          Download MalexOS JSON Backup
        </a>
      </div>
      <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={(event) => void handleProfileSave(event)}>
        <div>
          <label htmlFor="display-name" className="mb-1 block text-xs text-slate-400">
            Display name
          </label>
          <input
            id="display-name"
            required
            maxLength={60}
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-cyan-300/40"
          />
        </div>
        <div>
          <label htmlFor="water-goal" className="mb-1 block text-xs text-slate-400">
            Daily water goal (ml)
          </label>
          <input
            id="water-goal"
            inputMode="numeric"
            required
            value={waterGoal}
            onChange={(event) => setWaterGoal(event.target.value)}
            className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-cyan-300/40"
          />
        </div>
        <div>
          <label htmlFor="max-hr" className="mb-1 block text-xs text-slate-400">
            Max heart rate
          </label>
          <input
            id="max-hr"
            inputMode="numeric"
            required
            value={maxHr}
            onChange={(event) => setMaxHr(event.target.value)}
            className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-cyan-300/40"
          />
        </div>
        <div>
          <label htmlFor="weight-lb" className="mb-1 block text-xs text-slate-400">
            Weight (lb)
          </label>
          <input
            id="weight-lb"
            inputMode="decimal"
            value={weightLb}
            onChange={(event) => setWeightLb(event.target.value)}
            className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-cyan-300/40"
          />
        </div>
        <div className="sm:col-span-2 rounded-2xl border border-rose-400/20 bg-rose-500/[0.05] p-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-rose-200/80">
            Live Bluetooth Coach Settings
          </p>
          <label htmlFor="rest-target-pct" className="mt-3 mb-1 block text-xs text-slate-400">
            Rest target · {restTargetPct}% Max HR
          </label>
          <input
            id="rest-target-pct"
            type="range"
            min={50}
            max={85}
            step={1}
            value={restTargetPct}
            onChange={(event) => setRestTargetPct(Number(event.target.value))}
            className="w-full accent-rose-300"
          />
          <p className="mt-2 font-mono text-sm text-rose-100">
            Target Recovery BPM = {targetRecoveryBpm}
          </p>
          <label className="mt-4 flex items-center gap-3 text-sm text-slate-200">
            <input
              type="checkbox"
              checked={voiceCoachEnabled}
              onChange={(event) => setVoiceCoachEnabled(event.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-black/40"
            />
            Voice coach enabled
          </label>
          <label className="mt-3 flex items-center gap-3 text-sm text-slate-200">
            <input
              type="checkbox"
              checked={audioChimeEnabled}
              onChange={(event) => setAudioChimeEnabled(event.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-black/40"
            />
            Audio chime enabled
          </label>
        </div>
        <div className="sm:col-span-2">
          <label className="flex items-center gap-3 text-sm text-slate-200">
            <input
              type="checkbox"
              checked={demoMode}
              onChange={(event) => setDemoMode(event.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-black/40"
            />
            Demo mode
          </label>
        </div>
        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={saving}
            className="h-11 rounded-full bg-white px-5 text-sm font-semibold text-slate-950 hover:bg-slate-200 disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save calibration'}
          </button>
          {saveMessage ? (
            <p className="mt-2 text-sm text-slate-400" role="status">
              {saveMessage}
            </p>
          ) : null}
        </div>
      </form>
    </section>
  );
}

export default function TelemetryPage() {
  const { data, loading, error, refresh, syncWhoop, syncingWhoop, whoopNotice } = useVitalis();
  const days = useMemo(() => chronological(data?.historyMetrics ?? []), [data?.historyMetrics]);

  return (
    <HudShell>
      <div className="text-slate-100">
          {loading ? (
            <TelemetrySkeleton />
          ) : error && !data ? (
            <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-6" role="alert">
              <h1 className="text-lg font-semibold">Telemetry unavailable</h1>
              <p className="mt-2 text-sm text-rose-100/80">{error}</p>
            </div>
          ) : !data ? (
            <p className="text-sm text-slate-400">Sign in to inspect WHOOP telemetry.</p>
          ) : (
            <div className="space-y-5">
              <header>
                <p className="font-mono text-[11px] uppercase tracking-[0.28em] text-indigo-300/80">
                  MalexOS // Telemetry, PR Vault & Calibration
                </p>
                <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                  Deep Calibration
                </h1>
              </header>

              <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4" aria-label="WHOOP connection control">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-400">
                      Connection Control
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                          data.whoopConnected && !data.usingDemoTelemetry
                            ? 'bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/35'
                            : 'bg-amber-400/15 text-amber-200 ring-1 ring-amber-400/35'
                        }`}
                      >
                        {data.whoopConnected && !data.usingDemoTelemetry ? 'Connected' : 'Demo'}
                      </span>
                      <p className="text-sm text-slate-300">Last synced {formatStamp(data.whoopLastSyncedAt)}</p>
                    </div>
                    {whoopNotice ? (
                      <p className="mt-2 text-sm text-cyan-200" role="status">
                        {whoopNotice}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href="/api/whoop/connect"
                      className="inline-flex h-11 items-center rounded-full bg-cyan-300 px-4 text-sm font-semibold text-slate-950 hover:bg-cyan-200"
                    >
                      Connect / Reconnect WHOOP
                    </a>
                    <button
                      type="button"
                      disabled={syncingWhoop}
                      onClick={() => void syncWhoop()}
                      className="h-11 rounded-full border border-white/15 px-4 text-sm text-slate-100 hover:bg-white/5 disabled:opacity-50"
                    >
                      {syncingWhoop ? 'Syncing…' : 'Sync Now'}
                    </button>
                  </div>
                </div>
              </section>

              <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold text-white">14-Day Recovery & Strain</h2>
                  <p className="text-xs text-slate-400">Bars = recovery zone · Cyan line = strain 0–21</p>
                </div>
                <div className="mt-3 overflow-x-auto">
                  <RecoveryStrainChart days={days} />
                </div>
                <ul className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-400">
                  <li>
                    <span className="mr-1 inline-block h-2 w-2 rounded-full bg-emerald-400" /> Green recovery
                  </li>
                  <li>
                    <span className="mr-1 inline-block h-2 w-2 rounded-full bg-amber-300" /> Yellow recovery
                  </li>
                  <li>
                    <span className="mr-1 inline-block h-2 w-2 rounded-full bg-rose-400" /> Red recovery
                  </li>
                </ul>
              </section>

              <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold text-white">14-Day HRV & Resting Heart Rate</h2>
                  <p className="text-xs text-slate-400">Violet = HRV ms · Rose = RHR bpm</p>
                </div>
                <div className="mt-3 overflow-x-auto">
                  <HrvRhrChart days={days} />
                </div>
              </section>

              <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold text-white">Sleep Architecture</h2>
                  <p className="text-xs text-slate-400">Deep + REM + Light stacked by night</p>
                </div>
                <div className="mt-3 overflow-x-auto">
                  <SleepStackChart days={days} />
                </div>
                <ul className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-400">
                  <li>
                    <span className="mr-1 inline-block h-2 w-2 rounded-full bg-indigo-500" /> Deep
                  </li>
                  <li>
                    <span className="mr-1 inline-block h-2 w-2 rounded-full bg-violet-400" /> REM
                  </li>
                  <li>
                    <span className="mr-1 inline-block h-2 w-2 rounded-full bg-sky-400" /> Light
                  </li>
                </ul>
              </section>

              <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                <h2 className="text-lg font-semibold text-white">Synced WHOOP Workouts</h2>
                <ul className="mt-4 space-y-3">
                  {data.whoopWorkouts.length === 0 ? (
                    <li className="text-sm text-slate-500">No WHOOP workouts synced yet.</li>
                  ) : (
                    data.whoopWorkouts.map((workout) => (
                      <li key={workout.id} className="rounded-xl border border-white/10 bg-black/20 p-3">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <p className="font-medium text-white">{workout.sport_name || 'WHOOP Workout'}</p>
                            <p className="mt-1 text-xs text-slate-400">
                              {new Date(workout.start_time).toLocaleString()}
                            </p>
                          </div>
                          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-300 sm:grid-cols-4">
                            <div>
                              <dt className="text-slate-500">Strain</dt>
                              <dd className="font-mono">{workout.strain?.toFixed(1) ?? '—'}</dd>
                            </div>
                            <div>
                              <dt className="text-slate-500">Avg / Max HR</dt>
                              <dd className="font-mono">
                                {workout.avg_hr ?? '—'} / {workout.max_hr ?? '—'}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-500">Energy</dt>
                              <dd className="font-mono">{workout.kilojoule ?? '—'} kJ</dd>
                            </div>
                          </dl>
                        </div>
                        <div className="mt-3">
                          <ZoneBar workout={workout} />
                          <p className="mt-1 text-[11px] text-slate-500">HR Zones 0–5</p>
                        </div>
                      </li>
                    ))
                  )}
                </ul>
              </section>

              <PersonalRecordsTable records={data.personalRecords} />

              <ProfileCalibrationForm
                key={data.profile.updated_at}
                profile={data.profile}
                onSaved={refresh}
              />
            </div>
          )}
      </div>
    </HudShell>
  );
}
