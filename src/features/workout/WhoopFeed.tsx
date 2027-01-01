'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useOSActions, useOSMeta } from '@/components/OSProvider';
import {
  computeHrPctOfMax,
  computeWeeklyHrZones,
  extractRawZoneMinutes,
  type RawHrZoneMinutes,
} from '@/lib/analytics/physiology';
import { formatDateRelative, formatMinutes } from '@/lib/format';
import type { OSPayload, WhoopWorkout } from '@/types/os';
import {
  FEED_FILTERS,
  FEED_PAGE_SIZE,
  FOCUS_CLASS,
  STRAIN_CIRCUMFERENCE,
  TIME_OF_DAY_LABELS,
  isStrengthSport,
  localParts,
  quietButtonClass,
  strainStrokeClass,
  toNumber,
  workoutTimeOfDay,
  type FeedFilter,
  type SessionWithSets,
} from '@/features/workout/draftEngine';

export function WhoopFeed({
  data,
  whoopToSession,
  onLogStrength,
}: {
  data: OSPayload;
  whoopToSession: Map<string, SessionWithSets>;
  onLogStrength: (workout: WhoopWorkout) => void;
}) {
  const { syncing } = useOSMeta();
  const { syncWhoop } = useOSActions();
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [visibleCount, setVisibleCount] = useState(FEED_PAGE_SIZE);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState('');
  const hasWorkouts = data.whoopWorkouts.length > 0;

  const workouts = useMemo(
    () =>
      filter === 'all'
        ? data.whoopWorkouts
        : data.whoopWorkouts.filter((w) => workoutTimeOfDay(w, data.timezone) === filter),
    [data.whoopWorkouts, data.timezone, filter],
  );
  const visible = workouts.slice(0, visibleCount);

  async function runSync() {
    setSyncError(null);
    setSyncStatus('');
    const result = await syncWhoop('incremental');
    if (!result.ok) {
      setSyncError(result.error ?? 'WHOOP sync failed');
      return;
    }
    const count = result.syncedWorkouts ?? 0;
    setSyncStatus(`Synced ${count} WHOOP workout${count === 1 ? '' : 's'}.`);
  }

  return (
    <section aria-labelledby="whoop-workouts-heading" className="flex min-w-0 flex-col gap-4">
      <h2 id="whoop-workouts-heading" className="font-headline text-[20px] leading-7 text-on-surface">
        WHOOP Workouts
      </h2>

      {hasWorkouts ? (
        <div
          role="group"
          aria-label="Filter WHOOP workouts by time of day"
          className="flex flex-wrap gap-1.5"
        >
          {FEED_FILTERS.map((option) => {
            const active = filter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setFilter(option.value);
                  setVisibleCount(FEED_PAGE_SIZE);
                }}
                className={`min-h-11 rounded-full border px-3 py-1 font-body text-xs transition-colors duration-100 ${FOCUS_CLASS} ${
                  active
                    ? 'border-outline bg-surface-container-high text-on-surface'
                    : 'border-outline-subtle bg-surface text-on-surface-muted hover:text-on-surface'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <p role="status" className={syncStatus ? 'font-body text-xs text-on-surface-muted' : 'sr-only'}>
        {syncStatus}
      </p>
      {syncError ? (
        <p role="alert" className="font-body text-xs text-on-surface">
          {syncError}
        </p>
      ) : null}

      {!hasWorkouts ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline-subtle bg-surface px-4 py-3.5">
          <p className="font-body text-sm text-on-surface-variant">No WHOOP workouts synced yet</p>
          {data.whoop.connected ? (
            <button
              type="button"
              className={quietButtonClass}
              disabled={syncing}
              onClick={() => void runSync()}
            >
              {syncing ? 'Syncing…' : 'Sync WHOOP'}
            </button>
          ) : (
            <Link href="/settings#whoop-sync" className={quietButtonClass}>
              Connect WHOOP
            </Link>
          )}
        </div>
      ) : visible.length > 0 ? (
        <>
          {visible.map((w) => (
            <WhoopWorkoutCard
              key={w.id}
              workout={w}
              todayDate={data.todayDate}
              timeZone={data.timezone}
              profileMaxHr={data.profile.max_hr}
              pairedSession={whoopToSession.get(w.id)}
              onLogStrength={onLogStrength}
            />
          ))}
          {workouts.length > visible.length ? (
            <button
              type="button"
              className={`${quietButtonClass} min-h-11 self-center`}
              onClick={() => setVisibleCount(workouts.length)}
            >
              Show all ({workouts.length})
            </button>
          ) : null}
        </>
      ) : (
        <p className="rounded-2xl border border-outline-subtle bg-surface px-4 py-3.5 font-body text-sm text-on-surface-muted">
          No {filter === 'all' ? '' : `${TIME_OF_DAY_LABELS[filter].toLowerCase()} `}WHOOP workouts
          in this feed.
        </p>
      )}
    </section>
  );
}

const WEEKLY_ZONE_SEGMENTS: Array<{
  key: keyof Pick<RawHrZoneMinutes, 'z0' | 'z1' | 'z2' | 'z3' | 'z4' | 'z5'>;
  label: string;
  bar: string;
  text: string;
}> = [
  { key: 'z0', label: 'Z0', bar: 'bg-surface-container-highest', text: 'text-on-surface-variant' },
  { key: 'z1', label: 'Z1', bar: 'bg-outline', text: 'text-on-surface-variant' },
  { key: 'z2', label: 'Z2', bar: 'bg-water-cyan', text: 'text-water-cyan' },
  { key: 'z3', label: 'Z3', bar: 'bg-recovery-green', text: 'text-recovery-green' },
  { key: 'z4', label: 'Z4', bar: 'bg-recovery-amber', text: 'text-recovery-amber' },
  { key: 'z5', label: 'Z5', bar: 'bg-recovery-red', text: 'text-recovery-red' },
];

function WhoopWorkoutCard({
  workout: w,
  todayDate,
  timeZone,
  profileMaxHr,
  pairedSession,
  onLogStrength,
}: {
  workout: WhoopWorkout;
  todayDate: string;
  timeZone: string;
  profileMaxHr: number | null | undefined;
  pairedSession?: SessionWithSets;
  onLogStrength: (workout: WhoopWorkout) => void;
}) {
  const strain = toNumber(w.strain);
  const progress = strain == null ? 0 : Math.min(1, Math.max(0, strain / 21));
  const offset = STRAIN_CIRCUMFERENCE * (1 - progress);

  const start = localParts(w.start_time, w.timezone_offset, timeZone);
  const end = w.end_time ? localParts(w.end_time, w.timezone_offset, timeZone) : null;
  const durationMin =
    toNumber(w.duration_min) ??
    (w.end_time ? (Date.parse(w.end_time) - Date.parse(w.start_time)) / 60_000 : null);
  const kcal = w.kilojoule ? `${Math.round(Number(w.kilojoule) * 0.239006)} kcal` : '';
  const distanceMeter = toNumber(w.distance_meter);
  const distance =
    distanceMeter != null && distanceMeter > 0
      ? `${(distanceMeter / 1609.344).toFixed(2)} mi`
      : null;
  const percentRecorded = toNumber(w.percent_recorded);

  const meta = [
    start ? formatDateRelative(start.dayDate, todayDate) : null,
    start ? (end ? `${start.clock} – ${end.clock}` : start.clock) : null,
    durationMin != null && Number.isFinite(durationMin) && durationMin > 0
      ? formatMinutes(durationMin)
      : null,
    kcal || null,
    distance,
  ].filter((part): part is string => Boolean(part));

  const zones = extractRawZoneMinutes(w.zone_durations);
  const zoneSegments = WEEKLY_ZONE_SEGMENTS.map((zone) => ({
    label: zone.label,
    minutes: zones?.[zone.key] ?? 0,
    bar: zone.bar,
    text: zone.text,
  }));
  const zoneTotal = zones?.total ?? 0;

  const avgHr = toNumber(w.avg_hr);
  const maxHr = toNumber(w.max_hr);
  const pctMax = profileMaxHr != null ? computeHrPctOfMax(maxHr, profileMaxHr) : null;

  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-outline-subtle bg-surface-container-low p-4 sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <div
            className="relative flex h-16 w-16 shrink-0 items-center justify-center"
            role="img"
            aria-label={strain != null ? `Strain ${strain.toFixed(1)} of 21` : 'Strain unavailable'}
          >
            <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
              <circle
                cx="32"
                cy="32"
                r="26"
                fill="none"
                stroke="currentColor"
                strokeWidth="4"
                className="text-outline-subtle"
              />
              {progress > 0 ? (
                <circle
                  cx="32"
                  cy="32"
                  r="26"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4"
                  strokeDasharray={STRAIN_CIRCUMFERENCE}
                  strokeDashoffset={offset}
                  strokeLinecap="round"
                  className={strainStrokeClass(strain)}
                />
              ) : null}
            </svg>
            <span className="absolute font-mono text-[14px] tabular-nums text-on-surface">
              {strain != null ? strain.toFixed(1) : '—'}
            </span>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-headline text-[17px] leading-6 text-on-surface">
                {w.sport_name || 'Workout'}
              </h3>
              <span className="rounded-full border border-outline-subtle bg-surface-container px-2 py-0.5 font-body text-[11px] text-on-surface-muted">
                {TIME_OF_DAY_LABELS[workoutTimeOfDay(w, timeZone)]}
              </span>
              {pairedSession ? (
                <span className="rounded-full border border-outline-subtle bg-surface px-2 py-0.5 font-body text-[11px] text-on-surface-variant">
                  Paired · {pairedSession.title} · {pairedSession.sets.length} sets
                </span>
              ) : null}
              {percentRecorded != null && percentRecorded < 90 ? (
                <span className="rounded-full border border-outline-subtle bg-surface px-2 py-0.5 font-mono text-[11px] tabular-nums text-on-surface-muted">
                  {Math.round(percentRecorded)}% HR recorded
                </span>
              ) : null}
            </div>
            <span className="font-mono text-[12px] tabular-nums text-on-surface-variant">
              {meta.join(' · ')}
            </span>
            {pctMax != null ? (
              <span className="inline-flex min-h-6 items-center rounded-full border border-outline-subtle bg-surface px-2 font-mono text-[11px] tabular-nums text-on-surface">
                {pctMax}% max
              </span>
            ) : null}
          </div>
        </div>
        <dl className="flex items-center gap-6 text-right">
          <div className="flex flex-col">
            <dt className="font-body text-[11px] text-on-surface-muted">Avg HR</dt>
            <dd className="font-mono text-[16px] tabular-nums text-on-surface">
              {avgHr != null ? Math.round(avgHr) : '—'}
            </dd>
          </div>
          <div className="flex flex-col">
            <dt className="font-body text-[11px] text-on-surface-muted">Max HR</dt>
            <dd className="font-mono text-[16px] tabular-nums text-on-surface">
              {maxHr != null ? Math.round(maxHr) : '—'}
            </dd>
          </div>
        </dl>
      </header>

      {zoneTotal > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div
            aria-hidden="true"
            className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface-container"
          >
            {zoneSegments
              .filter((z) => z.minutes > 0)
              .map((z) => (
                <div
                  key={z.label}
                  className={`h-full ${z.bar}`}
                  style={{ flexGrow: z.minutes, flexBasis: 0 }}
                  title={`${z.label}: ${z.minutes}m`}
                />
              ))}
          </div>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {zoneSegments.map((z) => (
              <li key={z.label}>
                <span
                  className={`inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums ${
                    z.minutes > 0 ? z.text : 'text-on-surface-muted'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-[2px] ${z.bar}`} aria-hidden="true" />
                  {z.label} {z.minutes}m
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="font-mono text-[11px] text-on-surface-muted">No heart-rate zone data recorded.</p>
      )}

      {!pairedSession && isStrengthSport(w.sport_name) ? (
        <button
          type="button"
          className={`${quietButtonClass} self-start`}
          onClick={() => onLogStrength(w)}
        >
          Log this session
        </button>
      ) : null}
    </article>
  );
}

export function WeeklyHrZonesPanel({ data }: { data: OSPayload }) {
  const weeklyZones = useMemo(
    () => computeWeeklyHrZones(data.whoopWorkouts, data.todayDate),
    [data.whoopWorkouts, data.todayDate],
  );
  const showRolling = weeklyZones.rolling4wState !== 'locked';

  return (
    <section
      aria-labelledby="weekly-hr-zones-heading"
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface px-4 py-3.5"
    >
      <h2 id="weekly-hr-zones-heading" className="font-headline text-[20px] leading-7 text-on-surface">
        Weekly HR zones
      </h2>
      {weeklyZones.locked ? (
        <p className="font-mono text-[12px] leading-4 text-on-surface-muted tabular-nums">
          This week: {weeklyZones.weekZones.total}m recorded · needs 30m for aerobic/anaerobic split
        </p>
      ) : (
        <>
          <div
            role="img"
            aria-label={`Weekly HR zones: ${WEEKLY_ZONE_SEGMENTS.map(
              (zone) => `${zone.label} ${weeklyZones.weekZones[zone.key]}m`,
            ).join(', ')}`}
            className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-surface-container"
          >
            {WEEKLY_ZONE_SEGMENTS.filter((zone) => weeklyZones.weekZones[zone.key] > 0).map((zone) => (
              <div
                key={zone.key}
                className={`h-full ${zone.bar}`}
                style={{ flexGrow: weeklyZones.weekZones[zone.key], flexBasis: 0 }}
                title={`${zone.label}: ${weeklyZones.weekZones[zone.key]}m`}
              />
            ))}
          </div>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {WEEKLY_ZONE_SEGMENTS.map((zone) => (
              <li key={zone.key}>
                <span className={`inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums ${zone.text}`}>
                  <span className={`h-1.5 w-1.5 rounded-[2px] ${zone.bar}`} aria-hidden="true" />
                  {zone.label} {weeklyZones.weekZones[zone.key]}m
                </span>
              </li>
            ))}
          </ul>
          <p className="font-mono text-[13px] leading-4 text-on-surface-variant tabular-nums">
            Aerobic {weeklyZones.aerobicSharePct != null ? `${weeklyZones.aerobicSharePct}%` : '—'} (
            {formatMinutes(weeklyZones.aerobicMin)}) · Anaerobic {formatMinutes(weeklyZones.anaerobicMin)}
          </p>
          {showRolling ? (
            <p className="font-mono text-[12px] leading-4 text-on-surface-muted tabular-nums">
              4-week Z2 {formatMinutes(weeklyZones.rolling4wZones.z2)}
              {weeklyZones.rolling4wState === 'provisional' ? ' · early' : ''}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

