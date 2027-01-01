'use client';

import Link from 'next/link';
import {
  CARD_CLASS,
  FOCUS_CLASS,
  METRIC_TILE_CLASS,
  MONO_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import { formatMinutes } from '@/lib/format';
import type { DesktopDayRollup, OSPayload } from '@/types/os';

const OPEN_LINK_CLASS = `-my-2 inline-flex min-h-11 items-center rounded-full px-2 text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`;

function todayMacRollup(data: OSPayload): DesktopDayRollup | null {
  if (data.desktopStatus?.today) return data.desktopStatus.today;
  return data.desktopActivity?.days.find((day) => day.dayDate === data.todayDate) ?? null;
}

function hasMacTelemetry(todayMac: DesktopDayRollup | null): todayMac is DesktopDayRollup {
  return todayMac != null && (todayMac.activeMin > 0 || todayMac.deepWorkMin > 0);
}

function formatSwitchRate(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function MacDayGlanceCard({ data }: { data: OSPayload }) {
  const status = data.desktopStatus;
  if (!status?.connected) return null;

  const todayMac = todayMacRollup(data);
  const showTelemetry = hasMacTelemetry(todayMac);
  const awaitingFirstBlock = !showTelemetry && status.presence === 'active';
  if (!showTelemetry && !awaitingFirstBlock) return null;

  const lateNight =
    showTelemetry && todayMac != null && todayMac.lateNightScreenMin > 0
      ? `Late-night ${formatMinutes(todayMac.lateNightScreenMin)}`
      : null;
  const apps =
    showTelemetry && todayMac != null
      ? todayMac.topApps
          .slice(0, 3)
          .map((app) => {
            const name = app.appName?.trim();
            if (!name) return null;
            return { name, minutes: app.minutes };
          })
          .filter((part): part is { name: string; minutes: number } => part != null)
      : [];
  const deepShare =
    showTelemetry && todayMac != null
      ? Math.min(100, (todayMac.deepWorkMin / Math.max(todayMac.activeMin, 1)) * 100)
      : 0;

  return (
    <article className={CARD_CLASS}>
      <header className="flex min-h-6 items-center justify-between gap-2">
        <h2 className={TITLE_CLASS}>Mac today</h2>
        <Link href="/charts" className={OPEN_LINK_CLASS}>
          Open Charts →
        </Link>
      </header>

      {awaitingFirstBlock ? (
        <p className={MONO_CLASS}>Mac active · awaiting first 5m block</p>
      ) : showTelemetry && todayMac != null ? (
        <>
          <dl className="grid grid-cols-2 gap-2">
            <div className={METRIC_TILE_CLASS}>
              <dt className="font-body text-[12px] text-on-surface-muted">Deep work</dt>
              <dd className="font-headline text-[28px] leading-[34px] tabular-nums text-on-surface">
                {formatMinutes(todayMac.deepWorkMin)}
              </dd>
            </div>
            <div className={METRIC_TILE_CLASS}>
              <dt className="font-body text-[12px] text-on-surface-muted">
                {todayMac.contextSwitchesPerHour != null ? 'Switches / hr' : 'Switches'}
              </dt>
              <dd className="font-mono text-[20px] tabular-nums text-on-surface">
                {todayMac.contextSwitchesPerHour != null
                  ? formatSwitchRate(todayMac.contextSwitchesPerHour)
                  : todayMac.contextSwitches}
              </dd>
            </div>
          </dl>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-container-high">
            <div
              className="h-full rounded-full bg-on-surface"
              style={{ width: `${deepShare}%` }}
            />
          </div>
          {lateNight ? <p className={MONO_CLASS}>{lateNight}</p> : null}
          {apps.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {apps.map((app) => (
                <li
                  key={app.name}
                  className="flex items-baseline justify-between gap-2 font-mono text-[12px] tabular-nums text-on-surface-muted"
                >
                  <span className="min-w-0 truncate">{app.name}</span>
                  <span>{formatMinutes(app.minutes)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </article>
  );
}
