'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode, type SubmitEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { HologramMount } from '@/components/HologramMount';
import { MacDayGlanceCard } from '@/components/MacDayGlanceCard';
import { useOS } from '@/components/OSProvider';
import { TodayGlanceCard } from '@/components/TodayGlanceCard';
import { WaterBottleCard } from '@/components/WaterBottleCard';
import {
  formatDateLong,
  formatDateRelative,
  formatDateShort,
  formatMinutes,
  formatTimeShort,
  getClientTodayDate,
  getHourInTimeZone,
  getRecoveryBgClass,
  getRecoveryColorClass,
  getRecoveryStatusLabel,
  splitInlineTags,
} from '@/lib/format';
import {
  computeBedtimeGuidance,
  computeHrPctOfMax,
  computeHrvTrendBand,
  computeStrainBudget,
  computeTotalSleepNeedMin,
} from '@/lib/analytics/physiology';
import type { DailyEntry, OSPayload, PersonalInsights, QuickNoteItem } from '@/types/os';

const GRID_CLASS = 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-start pt-2';
const CARD_CLASS = 'rounded-2xl bg-surface/85 border border-outline-subtle p-5 sm:p-6 flex flex-col gap-3.5';
const TITLE_CLASS = 'font-body text-[16px] font-semibold text-on-surface';
const MONO_CLASS = 'font-mono text-[12px] text-on-surface-muted tabular-nums';
const HEADLINE_CLASS = 'font-headline text-[28px] leading-[34px] tabular-nums text-on-surface';
const CHIP_CLASS =
  'inline-flex items-center rounded-full border border-outline-subtle bg-surface-container-low px-2 py-0.5 font-mono text-[11px] leading-4 text-on-surface-muted tabular-nums';
const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT_CLASS = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const PRIMARY_PILL_CLASS = `inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const SECONDARY_PILL_CLASS = `inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-outline-subtle bg-surface-container-low px-4 text-[13px] font-medium text-on-surface transition-colors duration-100 hover:border-outline hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const INLINE_TAG_PILL_CLASS =
  'inline-block rounded-full border border-outline-subtle bg-surface-container-low px-1.5 py-px font-mono text-[11px] text-on-surface-variant';
const DELTA_CLASS = 'font-mono text-[11px] text-on-surface-muted tabular-nums';

function toNumber(value: number | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatBedClock(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  const suffix = hours24 >= 12 ? 'p' : 'a';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(mins).padStart(2, '0')}${suffix}`;
}

function formatNapCredit(min: number): string {
  const rounded = Math.round(min);
  const sign = rounded > 0 ? '+' : '-';
  return `Nap credit ${sign}${formatMinutes(Math.abs(rounded))}`;
}

function recoveryZoneFromScore(score: number): 'green' | 'amber' | 'red' {
  if (score >= 67) return 'green';
  if (score >= 34) return 'amber';
  return 'red';
}

function isSundayOrMonday(dayDate: string): boolean {
  const ms = Date.parse(`${dayDate}T12:00:00Z`);
  if (!Number.isFinite(ms)) return false;
  const dow = new Date(ms).getUTCDay();
  return dow === 0 || dow === 1;
}

function formatBaselineDelta(delta: number, unit?: string): string | null {
  const rounded = Math.round(delta);
  if (rounded === 0) return null;
  const sign = rounded > 0 ? '+' : '−';
  const magnitude = Math.abs(rounded);
  return unit ? `${sign}${magnitude} ${unit}` : `${sign}${magnitude}`;
}

function InlineTaggedText({ text }: { text: string }) {
  const segments = splitInlineTags(text);
  if (segments.length === 0) return text;
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === 'tag' ? (
          <span key={`${segment.tag}-${index}`} className={INLINE_TAG_PILL_CLASS}>
            {segment.value}
          </span>
        ) : (
          <span key={index}>{segment.value}</span>
        ),
      )}
    </>
  );
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function shortTime(iso: string | null | undefined, timeZone: string): string | null {
  if (!iso) return null;
  const formatted = formatTimeShort(iso, timeZone);
  if (formatted === '—') return null;
  return formatted.replace(/\s*AM$/i, 'a').replace(/\s*PM$/i, 'p');
}

function handleImeSafeEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key !== 'Enter') return;
  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
    e.preventDefault();
    return;
  }
  e.preventDefault();
  e.currentTarget.form?.requestSubmit();
}

interface RecentBullet extends QuickNoteItem {
  dayDate: string;
}

interface JournalPreview {
  dayDate: string;
  text: string;
}

function newestEntries(entries: DailyEntry[], todayDate: string): DailyEntry[] {
  return entries
    .filter((entry) => entry.day_date <= todayDate)
    .sort((a, b) => (a.day_date === b.day_date ? 0 : a.day_date < b.day_date ? 1 : -1));
}

function collectRecentBullets(entries: DailyEntry[], todayDate: string): RecentBullet[] {
  const bullets: RecentBullet[] = [];
  for (const entry of newestEntries(entries, todayDate)) {
    const notes = [...(entry.quick_notes ?? [])].sort(
      (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
    );
    for (const note of notes) {
      if (bullets.length >= 3) return bullets;
      bullets.push({ ...note, dayDate: entry.day_date });
    }
  }
  return bullets;
}

function markdownPreview(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function collectJournalPreviews(entries: DailyEntry[], todayDate: string): JournalPreview[] {
  const previews: JournalPreview[] = [];
  for (const entry of newestEntries(entries, todayDate)) {
    const text = markdownPreview(entry.journal_markdown ?? '');
    if (!text) continue;
    previews.push({ dayDate: entry.day_date, text });
    if (previews.length >= 3) break;
  }
  return previews;
}

function ProgressBar({ value, fillClass, label }: { value: number; fillClass: string; label: string }) {
  const width = clampPercent(value);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(width)}
      className="h-1 w-full overflow-hidden rounded-full bg-surface-container-high"
    >
      <div
        className={`h-full rounded-full transition-[width] duration-200 ease-out ${fillClass}`}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}

function SecondaryLine({ parts }: { parts: Array<string | null> }) {
  const visible = parts.filter((part): part is string => Boolean(part));
  if (visible.length === 0) return null;
  return <p className={MONO_CLASS}>{visible.join(' · ')}</p>;
}

function QuietDetails({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary
        className={`flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-body text-[12px] text-on-surface-muted marker:hidden ${FOCUS_CLASS}`}
      >
        <span>{label}</span>
        <span
          aria-hidden="true"
          className="text-on-surface-muted transition-transform duration-100 group-open:rotate-180"
        >
          ▾
        </span>
      </summary>
      <div className="flex flex-col gap-1.5 pb-0.5">{children}</div>
    </details>
  );
}

function SkeletonCard({ tall = false }: { tall?: boolean }) {
  return (
    <div className={`${CARD_CLASS} motion-safe:animate-pulse`} aria-hidden="true">
      <div className="h-4 w-28 rounded bg-surface-container-high" />
      <div className={`${tall ? 'h-12 w-32' : 'h-8 w-40'} rounded bg-surface-container`} />
      <div className="h-1 w-full rounded-full bg-surface-container-high" />
      <div className="h-3 w-3/4 rounded bg-surface-container" />
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div role="status" aria-label="Loading home" className={GRID_CLASS}>
      <div className="flex flex-col gap-4 lg:col-span-4">
        <SkeletonCard tall />
        <SkeletonCard />
        <SkeletonCard />
      </div>
      <div className="hidden justify-center lg:col-span-4 lg:flex" aria-hidden="true">
        <div className="recovery-aura-neutral aspect-[3/4] w-full max-w-sm rounded-2xl motion-safe:animate-pulse" />
      </div>
      <div className="flex flex-col gap-4 lg:col-span-4">
        <SkeletonCard />
        <SkeletonCard tall />
        <SkeletonCard />
      </div>
      <span className="sr-only">Loading your daily overview…</span>
    </div>
  );
}

function WhoopStatus({ data }: { data: OSPayload }) {
  const { syncing, syncWhoop } = useOS();
  const [error, setError] = useState<string | null>(null);
  const { primary, pendingCycle } = data.currentVitals;

  async function handleSync() {
    setError(null);
    const result = await syncWhoop('incremental');
    if (!result.ok && result.code !== 'sync_in_progress') {
      setError(result.error || 'WHOOP sync could not complete.');
    }
  }

  return (
    <>
      {pendingCycle ? (
        <p
          role="status"
          className="flex items-center gap-2 rounded-xl border border-outline-subtle bg-surface-container-low/60 px-3.5 py-2 font-mono text-[11px] leading-4 text-on-surface-muted"
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-on-surface-muted" aria-hidden="true" />
          <span>{pendingCycle.day_date === data.todayDate ? "Today's WHOOP cycle is in progress · Recovery pending" : "Latest WHOOP cycle is in progress · Recovery pending"}</span>
        </p>
      ) : null}

      {data.whoop.connected && !primary ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface-container-low/60 p-4">
          <p className="font-body text-[13px] leading-5 text-on-surface-variant">
            WHOOP is connected — awaiting first scored cycle
          </p>
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={syncing}
            className={`${SECONDARY_PILL_CLASS} self-start`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {syncing ? 'Syncing…' : 'Sync now'}
          </button>
          {error ? (
            <p role="alert" className="font-body text-[12px] text-on-surface-variant">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}

      {!data.whoop.connected ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-outline-subtle bg-surface-container-low/60 p-4">
          <p className="font-body text-[13px] leading-5 text-on-surface-variant">
            Connect WHOOP in settings to sync recovery, sleep, and strain
          </p>
          <Link href="/settings#whoop-sync" className={`${SECONDARY_PILL_CLASS} self-start`}>
            Open settings
          </Link>
        </div>
      ) : null}
    </>
  );
}

function RecoveryCard({ data, insights }: { data: OSPayload; insights: PersonalInsights | null }) {
  const { primary, isHistorical } = data.currentVitals;
  const recoveryScore = toNumber(primary?.recovery_score);
  const calibrating = primary?.user_calibrating === true;
  const hrv = toNumber(primary?.hrv_rmssd_milli);
  const rhr = toNumber(primary?.resting_heart_rate);
  const spo2 = toNumber(primary?.spo2_percentage);
  const skin = toNumber(primary?.skin_temp_celsius);
  const showDate = primary != null && primary.day_date !== data.todayDate;
  const hrvDelta =
    insights != null &&
    insights.baselines.hrv.state !== 'locked' &&
    insights.baselines.hrv.delta != null &&
    hrv != null
      ? formatBaselineDelta(insights.baselines.hrv.delta, 'ms')
      : null;
  const hrvBand = useMemo(
    () => computeHrvTrendBand(data.allHistoryMetrics, data.todayDate),
    [data.allHistoryMetrics, data.todayDate],
  );
  const showHrvBandPill = hrvBand.state !== 'locked' && hrvBand.band != null;
  const hrvBandPillLabel =
    hrvBand.band != null
      ? `HRV ${hrvBand.band}${hrvBand.state === 'provisional' ? ' · early' : ''}`
      : null;
  const rhrDelta =
    insights != null &&
    insights.baselines.rhr.state !== 'locked' &&
    insights.baselines.rhr.delta != null &&
    rhr != null
      ? formatBaselineDelta(insights.baselines.rhr.delta)
      : null;
  const zone = recoveryScore != null ? recoveryZoneFromScore(recoveryScore) : null;
  const pacingCue =
    zone === 'green'
      ? 'Green · Planned session & full focus blocks'
      : zone === 'amber'
        ? 'Amber · Drop 1 set per lift; steady focus'
        : zone === 'red'
          ? 'Red · Lighter session or walk; protect recovery'
          : null;
  const wearCoverage = insights?.wearCoverage14d;
  const showWearCoverage =
    data.whoop.connected && wearCoverage != null && wearCoverage.isLow;
  const illness = insights?.illnessSignal;
  const illnessDates = illness?.active
    ? Array.from(new Set(illness.signals.flatMap((signal) => signal.dates))).sort()
    : [];
  const illnessMetrics =
    illness?.active === true
      ? illness.signals.map((signal) => `${signal.label} ${signal.deltaText}`).join(', ')
      : null;

  return (
    <article className={CARD_CLASS}>
      <header className="flex min-h-6 flex-wrap items-center justify-between gap-2">
        <h2 className={TITLE_CLASS}>WHOOP recovery</h2>
        {showDate || calibrating ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {showDate && primary ? (
              <time
                dateTime={primary.day_date}
                title={`${isHistorical ? 'Most recent scored cycle' : 'Cycle'} from ${formatDateLong(primary.day_date)}`}
                className={CHIP_CLASS}
              >
                <span className="sr-only">Cycle date </span>
                {formatDateRelative(primary.day_date, data.todayDate)}
              </time>
            ) : null}
            {calibrating ? (
              <span className={CHIP_CLASS} title="WHOOP is still calibrating your baseline">
                Calibrating
              </span>
            ) : null}
          </div>
        ) : null}
      </header>

      <div className="flex flex-wrap items-baseline gap-3">
        <span
          className={`font-display text-[48px] leading-[54px] tabular-nums ${getRecoveryColorClass(recoveryScore)} ${
            calibrating ? 'opacity-80' : ''
          }`}
        >
          {recoveryScore != null ? `${Math.round(recoveryScore)}%` : '—'}
        </span>
        <span className="font-body text-[13px] text-on-surface-variant">
          {getRecoveryStatusLabel(recoveryScore)}
        </span>
      </div>

      <ProgressBar
        value={recoveryScore ?? 0}
        fillClass={`${getRecoveryBgClass(recoveryScore)} ${calibrating ? 'opacity-80' : ''}`}
        label="WHOOP recovery"
      />

      {pacingCue ? <p className={MONO_CLASS}>{pacingCue}</p> : null}

      {illness?.active && illnessMetrics ? (
        <div className="border-t border-outline-subtle pt-2">
          <p className={`${MONO_CLASS} leading-5`}>
            {illness.consecutiveNights}-night baseline shift · {illnessMetrics}
            {illnessDates.length > 0 ? ' · ' : null}
            {illnessDates.map((date, index) => (
              <span key={date}>
                {index > 0 ? ', ' : null}
                <Link
                  href={`/charts?date=${date}`}
                  className={`underline underline-offset-2 transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  {formatDateShort(date)}
                </Link>
              </span>
            ))}
            {' · '}
            <Link
              href={`/charts?date=${illnessDates[illnessDates.length - 1] ?? data.todayDate}`}
              className={`underline underline-offset-2 transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
            >
              Inspect →
            </Link>
          </p>
        </div>
      ) : null}

      {hrv != null || rhr != null || showHrvBandPill ? (
        <dl className="grid grid-cols-2 gap-3 pt-0.5">
          <div className="flex flex-col gap-0.5">
            <dt className="font-body text-[12px] text-on-surface-muted">HRV</dt>
            <dd className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
              <span className="font-mono text-[14px] text-on-surface tabular-nums">
                {hrv != null ? `${Math.round(hrv)} ms` : '—'}
              </span>
              {hrvDelta ? (
                <span title="vs your 30-day rolling HRV baseline" className={DELTA_CLASS}>
                  {hrvDelta}
                </span>
              ) : null}
              {showHrvBandPill && hrvBandPillLabel ? (
                <Link
                  href="/charts"
                  title={hrvBand.label}
                  className={`${CHIP_CLASS} ${FOCUS_CLASS} transition-colors duration-100 hover:text-on-surface`}
                >
                  {hrvBandPillLabel}
                </Link>
              ) : null}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="font-body text-[12px] text-on-surface-muted">RHR</dt>
            <dd className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
              <span className="font-mono text-[14px] text-on-surface tabular-nums">
                {rhr != null ? `${Math.round(rhr)} bpm` : '—'}
              </span>
              {rhrDelta ? (
                <span title="vs your 30-day rolling RHR baseline" className={DELTA_CLASS}>
                  {rhrDelta}
                </span>
              ) : null}
            </dd>
          </div>
        </dl>
      ) : null}

      {spo2 != null || skin != null ? (
        <QuietDetails label="Vitals & context">
          <SecondaryLine
            parts={[
              spo2 != null ? `SpO₂ ${spo2.toFixed(1)}%` : null,
              skin != null ? `Skin ${skin.toFixed(1)}°C` : null,
            ]}
          />
        </QuietDetails>
      ) : null}

      {showWearCoverage && wearCoverage ? (
        <p className={MONO_CLASS}>
          Wear coverage · {wearCoverage.coveredDays}/14 days — insights need consistent wear
        </p>
      ) : null}
    </article>
  );
}

function SleepCard({ data }: { data: OSPayload }) {
  const { primary } = data.currentVitals;
  const performance = toNumber(primary?.sleep_performance);
  const deep = toNumber(primary?.deep_min);
  const rem = toNumber(primary?.rem_min);
  const light = toNumber(primary?.light_min);
  const awake = toNumber(primary?.awake_min);
  const efficiency = toNumber(primary?.sleep_efficiency);
  const respiratory = toNumber(primary?.respiratory_rate);
  const sleepDebt = toNumber(primary?.sleep_debt_min);
  const consistency = toNumber(primary?.sleep_consistency);
  const needMin = computeTotalSleepNeedMin(primary);
  const napNeedMin = toNumber(primary?.sleep_need_nap_min);
  const inBed = toNumber(primary?.total_in_bed_min);
  const start = shortTime(primary?.sleep_start, data.timezone);
  const end = shortTime(primary?.sleep_end, data.timezone);
  const bedtime = useMemo(
    () => computeBedtimeGuidance(data.allHistoryMetrics, primary, data.todayDate),
    [data.allHistoryMetrics, data.todayDate, primary],
  );
  const bedtimeClock =
    bedtime.state !== 'locked' && bedtime.bedMin != null && bedtime.windDownMin != null
      ? `Target bed ${formatBedClock(bedtime.bedMin)} · Wind-down ${formatBedClock(bedtime.windDownMin)}${
          bedtime.state === 'provisional' ? ' · early' : ''
        }`
      : null;
  const payoffCopy =
    bedtime.payoff != null && bedtime.payoff.nights > 0
      ? `${bedtime.payoff.copy}${
          bedtime.state !== 'locked' && bedtime.payoff.payoffBedMin != null
            ? ` · Payoff bed ${formatBedClock(bedtime.payoff.payoffBedMin)}`
            : ''
        }`
      : null;

  const stages = [
    { key: 'deep', label: 'Deep', minutes: deep, className: 'bg-sleep-indigo' },
    { key: 'rem', label: 'REM', minutes: rem, className: 'bg-sleep-indigo/70' },
    { key: 'light', label: 'Light', minutes: light, className: 'bg-sleep-indigo/35' },
    { key: 'awake', label: 'Awake', minutes: awake != null && awake > 0 ? awake : null, className: 'bg-outline/50' },
  ].filter((stage): stage is typeof stage & { minutes: number } => stage.minutes != null);
  const segments = stages.filter((stage) => stage.minutes > 0);

  const windowLabel = start && end ? `${start}–${end}` : start ? `From ${start}` : end ? `Until ${end}` : null;
  const napLabel =
    primary?.nap_total_min != null && primary.nap_total_min > 0
      ? primary.nap_count != null && primary.nap_count > 0
        ? `${primary.nap_count} nap · ${primary.nap_total_min}m`
        : `+${primary.nap_total_min}m nap`
      : null;
  const sleepDetailParts = [
    performance != null ? `Performance ${Math.round(performance)}%` : null,
    sleepDebt != null ? `Debt ${formatMinutes(sleepDebt)}` : null,
    consistency != null ? `Consistency ${Math.round(consistency)}%` : null,
    needMin != null ? `Need ${formatMinutes(needMin)}` : null,
    napNeedMin != null && napNeedMin !== 0 ? formatNapCredit(napNeedMin) : null,
    inBed != null ? `In bed ${formatMinutes(inBed)}` : null,
    napLabel,
    respiratory != null ? `${respiratory.toFixed(1)} rpm` : null,
    payoffCopy,
  ];
  const hasSleepDetails = sleepDetailParts.some((part) => Boolean(part));

  return (
    <article className={CARD_CLASS}>
      <header className="flex min-h-6 items-center justify-between gap-2">
        <h2 className={TITLE_CLASS}>Sleep</h2>
      </header>

      <p className="flex flex-wrap items-baseline gap-x-2.5">
        <span className={HEADLINE_CLASS}>{formatMinutes(primary?.sleep_duration_min)}</span>
        <span className={MONO_CLASS}>time asleep</span>
      </p>

      <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {segments.length > 0 ? (
          segments.map((segment) => (
            <div
              key={segment.key}
              className={`h-full basis-0 ${segment.className}`}
              style={{ flexGrow: segment.minutes }}
            />
          ))
        ) : (
          <div className="h-full w-full bg-surface-container-high" />
        )}
      </div>

      {stages.length > 0 ? (
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] leading-4 text-on-surface-variant tabular-nums">
          {stages.map((stage) => (
            <li key={stage.key} className="inline-flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${stage.className}`} aria-hidden="true" />
              <span>
                {stage.label} {formatMinutes(stage.minutes)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <SecondaryLine
        parts={[
          windowLabel,
          efficiency != null ? `${Math.round(efficiency)}% eff` : null,
        ]}
      />
      {bedtimeClock ? (
        <p className="font-mono text-[12px] text-sleep-indigo tabular-nums">{bedtimeClock}</p>
      ) : null}
      {hasSleepDetails ? (
        <QuietDetails label="Sleep details">
          <SecondaryLine parts={sleepDetailParts} />
        </QuietDetails>
      ) : null}
    </article>
  );
}

function StrainCard({ data }: { data: OSPayload }) {
  const { primary, pendingCycle, isOpenCycle } = data.currentVitals;
  const usePendingStrain =
    pendingCycle != null &&
    pendingCycle.day_date === data.todayDate &&
    toNumber(pendingCycle.strain) != null;
  const strainSource = usePendingStrain ? pendingCycle : primary;
  const showInProgress = usePendingStrain || isOpenCycle;
  const strain = toNumber(strainSource?.strain);
  const kilojoule = toNumber(strainSource?.kilojoule);
  const avgHr = toNumber(strainSource?.avg_hr);
  const maxHr = toNumber(strainSource?.max_hr);
  const steps = toNumber(strainSource?.step_count);
  const strainBudget = useMemo(
    () => computeStrainBudget(data.allHistoryMetrics, data.currentVitals, data.todayDate),
    [data.allHistoryMetrics, data.currentVitals, data.todayDate],
  );
  const showStrainTarget = strainBudget.state !== 'locked' && strainBudget.target != null;
  const pctMax =
    data.profile.max_hr != null ? computeHrPctOfMax(maxHr, data.profile.max_hr) : null;
  const hrParts = [
    avgHr != null ? `Avg ${Math.round(avgHr)}` : null,
    maxHr != null ? `Max ${Math.round(maxHr)}` : null,
  ].filter((part): part is string => part != null);

  return (
    <article className={CARD_CLASS}>
      <header className="flex min-h-6 items-center justify-between gap-2">
        <h2 className={TITLE_CLASS}>Day strain</h2>
        {showInProgress ? <span className={CHIP_CLASS}>In progress</span> : null}
      </header>

      <div className="flex items-baseline justify-between gap-2">
        <span className={HEADLINE_CLASS}>{strain != null ? Number(strain).toFixed(1) : '—'}</span>
        <span className={MONO_CLASS}>
          {kilojoule != null ? Math.round(Number(kilojoule) * 0.239006).toLocaleString() + ' kcal' : ''}
        </span>
      </div>

      <ProgressBar
        value={strain != null ? (strain / 21) * 100 : 0}
        fillClass="bg-on-surface"
        label="Day strain out of 21"
      />

      {showStrainTarget && strainBudget.target != null ? (
        <p className={MONO_CLASS} title={strainBudget.copy ?? undefined}>
          Target {strainBudget.target.toFixed(1)} ·{' '}
          {strainBudget.remaining != null ? `${strainBudget.remaining.toFixed(1)} left` : '—'}
          {strainBudget.state === 'provisional' ? ' · early' : ''}
        </p>
      ) : null}

      {hrParts.length > 0 || (steps != null && steps > 0) ? (
        <p className={MONO_CLASS}>
          {[
            hrParts.length > 0
              ? `${hrParts.join(' · ')} bpm${pctMax != null ? ` (${pctMax}% max)` : ''}`
              : null,
            steps != null && steps > 0 ? `${Math.round(steps).toLocaleString()} steps` : null,
          ]
            .filter((part): part is string => part != null)
            .join(' · ')}
        </p>
      ) : null}
    </article>
  );
}

function QuickJournalCard({ data }: { data: OSPayload }) {
  const { appendQuickBullet, deleteQuickBullet, restoreQuickBullet } = useOS();
  const noteInputId = useId();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [undo, setUndo] = useState<{ dayDate: string; bullet: QuickNoteItem } | null>(null);

  const todayDate = data.todayDate;
  const bullets = useMemo(() => collectRecentBullets(data.dailyEntries, todayDate), [data.dailyEntries, todayDate]);
  const previews = useMemo(
    () => (bullets.length > 0 ? [] : collectJournalPreviews(data.dailyEntries, todayDate)),
    [bullets.length, data.dailyEntries, todayDate],
  );

  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo(null), 6000);
    return () => window.clearTimeout(id);
  }, [undo]);

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const note = text.trim();
    if (!note) return;

    setText('');
    setError(null);
    setStatus('Quick note added.');

    const writeDay = getClientTodayDate(data.timezone);
    void appendQuickBullet(writeDay, note).then((result) => {
      if (result.ok) return;
      setText((current) => (current === '' ? note : current));
      setStatus('');
      setError(result.error || 'Could not save this note. Try again.');
    });
  }

  function handleDelete(bullet: RecentBullet) {
    if (bullet.pending) return;
    const removed: QuickNoteItem = {
      id: bullet.id,
      text: bullet.text,
      created_at: bullet.created_at,
    };
    setError(null);
    setStatus('Quick note deleted.');
    setUndo({ dayDate: bullet.dayDate, bullet: removed });
    void deleteQuickBullet(bullet.dayDate, bullet.id).then((result) => {
      if (result.ok) return;
      setUndo((current) => (current?.bullet.id === removed.id ? null : current));
      setStatus('');
      setError(result.error || 'Could not delete this note. Try again.');
    });
  }

  function handleUndo() {
    if (!undo) return;
    const { dayDate, bullet } = undo;
    setUndo(null);
    setError(null);
    setStatus('Quick note restored.');
    void restoreQuickBullet(dayDate, bullet).then((result) => {
      if (result.ok) return;
      setStatus('');
      setError(result.error || 'Could not restore this note. Try again.');
    });
  }

  const itemClass = `-mx-2 flex min-h-11 flex-col gap-1 rounded-lg px-2 py-2 transition-colors duration-100 hover:bg-surface-container-low ${FOCUS_CLASS}`;

  return (
    <article className={CARD_CLASS}>
      <header className="flex min-h-6 items-center justify-between gap-2">
        <h2 className={TITLE_CLASS}>Quick journal</h2>
        <Link
          href="/journal"
          className={`-my-2 inline-flex min-h-10 items-center rounded-full px-2 text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
        >
          Open journal
        </Link>
      </header>

      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <label className="sr-only" htmlFor={noteInputId}>
          Quick note for today
        </label>
        <input
          id={noteInputId}
          name="quick-note"
          type="text"
          autoComplete="off"
          maxLength={600}
          placeholder="Quick note for today…"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (error) setError(null);
          }}
          onKeyDown={handleImeSafeEnter}
          className={`${INPUT_CLASS} flex-1`}
        />
        <button type="submit" disabled={!text.trim()} className={PRIMARY_PILL_CLASS}>
          Save
        </button>
      </form>

      {error ? (
        <p role="alert" className="font-body text-[12px] text-on-surface-variant">
          {error}
        </p>
      ) : null}
      <p role="status" className="sr-only">
        {status}
      </p>

      <div className="border-t border-outline-subtle pt-1.5">
        {bullets.length > 0 ? (
          <ul className="flex flex-col divide-y divide-outline-subtle">
            {bullets.map((b) => (
              <li
                key={`${b.dayDate}-${b.id}`}
                aria-busy={b.pending ? true : undefined}
                className={`flex items-stretch gap-1 transition-opacity duration-150 ${b.pending ? 'opacity-60' : ''}`}
              >
                <Link href={`/journal?date=${b.dayDate}`} className={`${itemClass} min-w-0 flex-1`}>
                  <span className={MONO_CLASS}>
                    {formatDateRelative(b.dayDate, todayDate)}
                    {shortTime(b.created_at, data.timezone) ? ` · ${shortTime(b.created_at, data.timezone)}` : ''}
                  </span>
                  <span
                    className={`line-clamp-2 font-body text-[14px] leading-5 break-words text-pretty ${
                      b.dayDate === todayDate ? 'text-on-surface' : 'text-on-surface-variant'
                    }`}
                  >
                    <InlineTaggedText text={b.text} />
                  </span>
                </Link>
                <button
                  type="button"
                  disabled={Boolean(b.pending)}
                  aria-label={`Delete quick note: ${b.text}`}
                  onClick={() => handleDelete(b)}
                  className={`inline-flex h-11 w-11 shrink-0 items-center justify-center self-center rounded-full font-body text-[16px] text-on-surface-muted opacity-60 transition-opacity duration-100 hover:bg-surface-container-high hover:text-on-surface hover:opacity-100 focus-visible:opacity-100 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_CLASS}`}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            ))}
          </ul>
        ) : previews.length > 0 ? (
          <ul aria-label="Recent journal entries" className="flex flex-col divide-y divide-outline-subtle">
            {previews.map((preview) => (
              <li key={preview.dayDate}>
                <Link href={`/journal?date=${preview.dayDate}`} className={itemClass}>
                  <span className={MONO_CLASS}>
                    {formatDateRelative(preview.dayDate, todayDate)} · Journal
                  </span>
                  <span className="line-clamp-2 font-body text-[14px] leading-5 break-words text-on-surface-variant text-pretty">
                    {preview.text}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="pt-1.5 font-body text-[13px] leading-5 text-on-surface-muted text-pretty">
            Quick notes you add here are saved to today&apos;s journal.
          </p>
        )}

        {undo ? (
          <div
            role="status"
            className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-1.5 font-body text-[13px] text-on-surface-variant"
          >
            <span>
              Note deleted ·{' '}
              <button
                type="button"
                onClick={handleUndo}
                className={`min-h-8 font-medium text-on-surface underline underline-offset-2 ${FOCUS_CLASS}`}
              >
                Undo
              </button>
            </span>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setUndo(null)}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-full text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        ) : null}
      </div>
    </article>
  );
}

function EveningShutdownStrip({ data }: { data: OSPayload }) {
  const hour = getHourInTimeZone(new Date(), data.timezone);
  if (hour < 17) return null;

  const todayDate = data.todayDate;
  const openMits = data.tasks.filter(
    (task) =>
      task.status === 'todo' && task.is_priority === true && task.scheduled_date === todayDate,
  ).length;
  const settledHabitIds = new Set(
    data.habitLogs
      .filter(
        (log) =>
          log.day_date === todayDate && (log.completed === true || Boolean(log.exempt_reason)),
      )
      .map((log) => log.habit_id),
  );
  const remainingDailyHabits = data.habits.filter(
    (habit) =>
      !habit.archived && habit.cadence === 'daily' && !settledHabitIds.has(habit.id),
  ).length;
  if (openMits === 0 && remainingDailyHabits === 0) return null;

  const leftParts = ['Evening'];
  if (openMits > 0) leftParts.push(`${openMits} open MITs`);
  if (remainingDailyHabits > 0) leftParts.push(`${remainingDailyHabits} protocol left`);
  const showWeeklyReview = isSundayOrMonday(todayDate);

  return (
    <section
      aria-label="Evening shutdown"
      className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-outline-subtle bg-surface/85 px-4 py-2.5"
    >
      <p className="font-mono text-[12px] leading-4 text-on-surface-muted tabular-nums">
        {leftParts.join(' · ')}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link
          href="/today"
          className={`inline-flex min-h-10 items-center font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
        >
          Close day →
        </Link>
        <Link
          href={`/journal?date=${todayDate}`}
          className={`inline-flex min-h-10 items-center font-body text-[13px] text-on-surface-variant transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
        >
          Evening journal →
        </Link>
        {showWeeklyReview ? (
          <Link
            href="/journal?view=review"
            className={`inline-flex min-h-10 items-center font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
          >
            Weekly review →
          </Link>
        ) : null}
      </div>
    </section>
  );
}

function HomeDashboard({ data, insights }: { data: OSPayload; insights: PersonalInsights | null }) {
  const manifesto = data.profile.manifesto.trim();

  return (
    <>
      {manifesto ? (
        <p title={manifesto} className="mb-2 truncate pt-1 font-body text-[13px] text-on-surface-muted">
          {manifesto}
        </p>
      ) : null}

      <div className={GRID_CLASS}>
        <section aria-label="Physiological essentials" className="flex min-w-0 flex-col gap-4 lg:col-span-4">
          <WhoopStatus data={data} />
          <RecoveryCard data={data} insights={insights} />
          <SleepCard data={data} />
          <StrainCard data={data} />
        </section>

        <div className="hidden justify-center lg:col-span-4 lg:flex">
          <HologramMount
            recoveryScore={toNumber(data.currentVitals.primary?.recovery_score)}
            whoopConnected={data.whoop.connected}
          />
        </div>

        <section aria-label="Daily inputs" className="flex min-w-0 flex-col gap-4 lg:col-span-4">
          <WaterBottleCard variant="card" />
          <TodayGlanceCard />
          <MacDayGlanceCard data={data} />
          <QuickJournalCard data={data} />
        </section>
      </div>

      <EveningShutdownStrip data={data} />
    </>
  );
}

export default function HomePage() {
  const { data, loading, error, refresh, insights } = useOS();
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    setRetrying(true);
    await refresh();
    setRetrying(false);
  };

  return (
    <AppShell>
      <h1 className="sr-only">Home</h1>
      {loading && !data ? (
        <HomeSkeleton />
      ) : data ? (
        <>
          {error ? (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline-subtle bg-surface px-4 py-2 text-[13px] text-on-surface-variant"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void retry()}
                disabled={retrying}
                className={SECONDARY_PILL_CLASS}
              >
                {retrying ? 'Retrying…' : 'Retry'}
              </button>
            </div>
          ) : null}
          <HomeDashboard data={data} insights={insights} />
        </>
      ) : error ? (
        <section className={`${CARD_CLASS} mx-auto mt-10 w-full max-w-md`}>
          <h2 className={TITLE_CLASS}>Unable to load your overview</h2>
          <p role="alert" className="font-body text-[14px] text-on-surface-variant">
            {error}
          </p>
          <button
            type="button"
            onClick={() => void retry()}
            disabled={retrying}
            className={`${PRIMARY_PILL_CLASS} self-start`}
          >
            {retrying ? 'Retrying…' : 'Try again'}
          </button>
        </section>
      ) : (
        <HomeSkeleton />
      )}
    </AppShell>
  );
}
