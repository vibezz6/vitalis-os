'use client';

import {
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type SubmitEvent,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  AlertCircle,
  BookOpen,
  CalendarClock,
  ChevronDown,
  Download,
  Dumbbell,
  ListChecks,
  LogOut,
  Plus,
  RefreshCw,
  Repeat,
  Target,
  Timer,
  Trash,
  Upload,
  X,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { SimplicityModeSettingsCard } from '@/features/settings/SimplicityModeSettingsCard';
import { V2EcosystemSettingsCard } from '@/features/settings/V2EcosystemSettingsCard';
import { useSimpleMode } from '@/lib/ui/simple-mode';
import { useOSActions, useOSData, useOSMeta, type ProfileUpdateInput } from '@/components/OSProvider';
import { DesktopCompanionCard } from '@/components/settings/DesktopCompanionCard';
import {
  formatDateShort,
  formatHeightFeetInches,
  formatLastSynced,
  formatLiters,
  formatMinutes,
  getClientTimeZone,
  isValidTimeZone,
} from '@/lib/format';
import { isSubstantiveWhoopDay, shiftDayDate } from '@/lib/analytics/insights';
import { formatLast7DaysMarkdown } from '@/lib/os/markdown-export';
import {
  playQuietFocusChime,
  readFocusAlertPrefs,
  subscribeFocusAlertPrefs,
  writeFocusAlertPrefs,
  type FocusAlertPrefs,
} from '@/lib/focus-alerts';
import { EQUIPMENT_LABELS, MUSCLE_LABELS } from '@/lib/gym/catalog';
import type {
  Commitment,
  CommitmentCadence,
  CommitmentCategory,
  EquipmentType,
  Goal,
  Habit,
  MuscleGroup,
  OSPayload,
  Profile,
  WhoopErrorCode,
} from '@/types/os';

const SECTIONS = [
  { id: 'simplicity', label: 'Simple Mode' },
  { id: 'whoop-sync', label: 'WHOOP Sync' },
  { id: 'v2-ecosystem', label: 'Sleep, Lock-In & Bridges' },
  { id: 'profile-goals', label: 'Hydration & Profile' },
  { id: 'life-os', label: 'Life OS' },
  { id: 'commitments', label: 'Commitments' },
  { id: 'exercises-data', label: 'Exercises & Data' },
  { id: 'malexos-desktop', label: 'MalexOS Desktop' },
  { id: 'account', label: 'Account' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const CARD = 'flex scroll-mt-32 flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface/85 p-5 sm:p-6';
const SECTION_CARD =
  'flex scroll-mt-32 flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] sm:p-6';
const CARD_TITLE = 'font-headline text-[20px] leading-6 text-on-surface';
const CARD_DESC = 'font-body text-[13px] leading-5 text-on-surface-muted';
const BLOCK_TITLE = 'font-body text-[14px] leading-5 font-medium text-on-surface';
const LABEL = 'font-body text-[12px] leading-4 font-medium text-on-surface-muted';
const MONO = 'font-mono text-[12px] leading-4 text-on-surface-muted tabular-nums';
const INPUT_BASE = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 text-[16px] leading-5 text-on-surface transition-colors duration-100 placeholder:text-on-surface-muted/60 focus:border-outline disabled:opacity-60 sm:text-[14px] ${FOCUS}`;
const INPUT = `${INPUT_BASE} font-body`;
const INPUT_NUM = `${INPUT_BASE} font-mono tabular-nums`;
const BTN_BASE = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 py-2 font-body text-[13px] leading-5 font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const BTN_PRIMARY = `${BTN_BASE} bg-primary text-on-primary hover:opacity-90`;
const BTN_SECONDARY = `${BTN_BASE} border border-outline-subtle bg-surface-container-low text-on-surface hover:border-outline hover:bg-surface-container-high`;
const BTN_QUIET = `${BTN_BASE} text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface`;
const CARD_FOOTER = 'flex flex-wrap items-center justify-between gap-3 border-t border-outline-subtle pt-4';
const ALERT_BOX = 'rounded-xl border border-outline-subtle bg-surface-container-low px-4 py-3';

interface Feedback {
  ok: boolean;
  text: string;
}

function FeedbackLine({ feedback }: { feedback: Feedback | null }) {
  return (
    <>
      <p
        role="status"
        className={feedback?.ok ? 'font-body text-[13px] leading-5 text-on-surface-variant' : 'sr-only'}
      >
        {feedback?.ok ? feedback.text : ''}
      </p>
      {feedback && !feedback.ok ? (
        <p role="alert" className={`${ALERT_BOX} font-body text-[13px] leading-5 text-on-surface`}>
          {feedback.text}
        </p>
      ) : null}
    </>
  );
}

async function readError(res: Response, fallback: string): Promise<string> {
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  return json.error || fallback;
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

function isSectionId(value: string): value is SectionId {
  return SECTIONS.some((section) => section.id === value);
}

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  const diffMin = Math.max(0, Math.round((Date.now() - dt.getTime()) / 60_000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  return `${diffDays}d ago`;
}

const LAST_EXPORT_KEY = 'malexos:last-export-at';
const DEFAULT_FOCUS_ALERT_PREFS: FocusAlertPrefs = { sound: false, notify: false };

function getFocusAlertPrefsSnapshot(): string {
  return JSON.stringify(readFocusAlertPrefs());
}

function getFocusAlertPrefsServerSnapshot(): string {
  return JSON.stringify(DEFAULT_FOCUS_ALERT_PREFS);
}

function parseFocusAlertPrefs(raw: string): FocusAlertPrefs {
  try {
    const parsed = JSON.parse(raw) as Partial<FocusAlertPrefs>;
    return {
      sound: parsed.sound === true,
      notify: parsed.notify === true,
    };
  } catch {
    return { ...DEFAULT_FOCUS_ALERT_PREFS };
  }
}

function backupCaption(iso: string | null): string {
  if (!iso) return 'No local backup yet';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'No local backup yet';
  if (Date.now() - ms > 30 * 86_400_000) return 'Backup older than 30 days';
  return `Last backup · ${formatRelativeTime(iso)}`;
}

function clipperBookmarklet(origin: string): string {
  return `javascript:void(window.open('${origin}/capture?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title),'_blank'))`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readCountRows(value: unknown): Array<{ table: string; count: number }> {
  if (!isRecord(value)) return [];
  return Object.entries(value)
    .flatMap(([table, count]) =>
      typeof count === 'number' && Number.isFinite(count) && count > 0 ? [{ table, count }] : [],
    )
    .sort((a, b) => a.table.localeCompare(b.table));
}

function readTotalRows(value: unknown, rows: Array<{ table: string; count: number }>): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return rows.reduce((sum, row) => sum + row.count, 0);
}

function readWarnings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
}

function whoopUsesFallbackEncryptionKey(whoop: OSPayload['whoop']): boolean {
  return (whoop as { usingFallbackEncryptionKey?: boolean }).usingFallbackEncryptionKey === true;
}

async function refreshOS(refresh: () => Promise<void>): Promise<void> {
  await (refresh as (force?: boolean) => Promise<void>)(true);
}

const LAST_EXPORT_EVENT = 'malexos:last-export-at';

function subscribeLastExport(cb: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === LAST_EXPORT_KEY || event.key === null) cb();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(LAST_EXPORT_EVENT, cb);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(LAST_EXPORT_EVENT, cb);
  };
}

function getLastExportSnapshot(): string {
  try {
    return window.localStorage.getItem(LAST_EXPORT_KEY) ?? '';
  } catch {
    return '';
  }
}

function getLastExportServerSnapshot(): string {
  return '';
}

export default function SettingsPage() {
  return (
    <AppShell maxWidthClass="max-w-[1040px]">
      <Suspense fallback={<SettingsSkeleton />}>
        <SettingsView />
      </Suspense>
    </AppShell>
  );
}

function SettingsSkeleton() {
  return (
    <div role="status" className="grid grid-cols-1 gap-10 pt-2 lg:grid-cols-12">
      <span className="sr-only">Loading settings</span>
      <div className="h-40 animate-pulse rounded-2xl bg-surface lg:col-span-3" aria-hidden="true" />
      <div className="flex flex-col gap-6 lg:col-span-9" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-48 animate-pulse rounded-2xl border border-outline-subtle bg-surface" />
        ))}
      </div>
    </div>
  );
}

function SettingsView() {
  const searchParams = useSearchParams();
  const { data } = useOSData();
  const { loading, error } = useOSMeta();
  const { refresh } = useOSActions();
  const [active, setActive] = useState<SectionId>('simplicity');
  const { simpleMode } = useSimpleMode();
  const whoopParam = searchParams.get('whoop');
  const ready = data != null;

  // Sections mount after data loads, so honor deep links like /settings#whoop-sync then.
  useEffect(() => {
    if (!ready) return;
    const hash = window.location.hash.slice(1);
    if (!isSectionId(hash)) return;
    const frame = window.requestAnimationFrame(() => {
      setActive(hash);
      document.getElementById(hash)?.scrollIntoView({ block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [ready]);

  return (
    <div className="grid grid-cols-1 gap-10 pt-2 lg:grid-cols-12">
      <aside className="flex flex-col gap-6 lg:sticky lg:top-28 lg:col-span-3 lg:self-start">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-[28px] leading-[34px] text-on-surface">Settings</h1>
          <p className="font-body text-[13px] leading-5 text-on-surface-muted">Sync, preferences, and data</p>
        </div>

        <nav
          aria-label="Settings sections"
          className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:border-l lg:border-outline-subtle lg:pb-0"
        >
          {SECTIONS.map((section) => {
            const isActive = active === section.id;
            return (
              <a
                key={section.id}
                href={`#${section.id}`}
                onClick={() => setActive(section.id)}
                aria-current={isActive ? 'location' : undefined}
                className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-3.5 font-body text-[13px] leading-5 font-medium transition-colors duration-100 lg:-ml-px lg:rounded-none lg:border-0 lg:border-l lg:px-0 lg:py-2 lg:pl-4 lg:text-[14px] ${FOCUS} ${
                  isActive
                    ? 'border-outline bg-surface-container-high text-on-surface lg:border-primary lg:bg-transparent'
                    : 'border-outline-subtle bg-surface text-on-surface-muted hover:text-on-surface lg:border-transparent lg:bg-transparent'
                }`}
              >
                {section.label}
              </a>
            );
          })}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-col gap-6 lg:col-span-9">
        {error ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline-subtle bg-surface px-5 py-4 text-[14px] text-on-surface-variant"
          >
            <span>{error}</span>
            <button type="button" onClick={() => void refresh()} className={BTN_SECONDARY}>
              Retry
            </button>
          </div>
        ) : null}

        {data ? (
          <>
            <SimplicityModeSettingsCard />
            <WhoopCard data={data} whoopParam={whoopParam} />
            <V2EcosystemSettingsCard />
            <ProfileCard data={data} />
            <DesktopCompanionCard />
            {simpleMode ? (
              <details className="obsidian-disclosure rounded-2xl border border-outline-subtle bg-surface p-5">
                <summary className={`flex cursor-pointer list-none items-center justify-between font-body text-[14px] font-medium text-on-surface-variant marker:hidden hover:text-on-surface ${FOCUS}`}>
                  <span>Advanced settings, commitments &amp; data backups</span>
                  <span className="font-mono text-[11px] text-on-surface-muted">Expand</span>
                </summary>
                <div className="mt-5 flex flex-col gap-6">
                  <LifeOSCard data={data} />
                  <CommitmentsCard data={data} />
                  <ExercisesDataCard data={data} />
                </div>
              </details>
            ) : (
              <>
                <LifeOSCard data={data} />
                <CommitmentsCard data={data} />
                <ExercisesDataCard data={data} />
              </>
            )}
            <AccountCard email={data.user.email} />
          </>
        ) : loading ? (
          <div role="status" className="flex flex-col gap-6">
            <span className="sr-only">Loading settings</span>
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                aria-hidden="true"
                className="h-48 animate-pulse rounded-2xl border border-outline-subtle bg-surface"
              />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* WHOOP Cloud Sync                                                    */
/* ------------------------------------------------------------------ */

const OAUTH_MESSAGES: Record<string, Feedback> = {
  connected: { ok: true, text: 'WHOOP connected. Your recent cycles and workouts have been synced.' },
  denied: { ok: false, text: 'WHOOP authorization was cancelled or denied. Try connecting again.' },
  error: { ok: false, text: 'WHOOP connection failed during setup. Try connecting again.' },
  invalid_state: {
    ok: false,
    text: 'The WHOOP authorization session expired or could not be verified. Start the connection again.',
  },
};

const SYNC_ERROR_MESSAGES: Record<WhoopErrorCode, string> = {
  reconnect_required: 'Your WHOOP connection needs to be renewed. Reconnect WHOOP to keep syncing.',
  rate_limited: 'WHOOP is limiting requests right now. Wait a minute, then retry the sync.',
  upstream_unavailable: 'WHOOP could not be reached. Check your connection and retry in a moment.',
  save_failed: 'MalexOS could not save the latest WHOOP data. Retry the sync.',
  sync_in_progress: 'A WHOOP sync is already running. Give it a moment to finish.',
  truncated: 'WHOOP returned more records than one sync window. Run Backfill 90 Days to catch up.',
  unknown: 'The last WHOOP sync did not finish. Retry the sync.',
};

function syncErrorMessage(code: WhoopErrorCode | null | undefined, raw: string): string {
  if (code && code !== 'unknown' && Object.prototype.hasOwnProperty.call(SYNC_ERROR_MESSAGES, code)) {
    return SYNC_ERROR_MESSAGES[code];
  }
  const trimmed = raw.trim();
  const looksTechnical = /[{}<>]|\(\d{3}\)|failed to fetch|undefined|null|exception/i.test(trimmed);
  return trimmed && trimmed.length <= 160 && !looksTechnical ? trimmed : SYNC_ERROR_MESSAGES.unknown;
}

function WhoopCard({ data, whoopParam }: { data: OSPayload; whoopParam: string | null }) {
  const router = useRouter();
  const { syncing, syncMode } = useOSMeta();
  const { syncWhoop, disconnectWhoop } = useOSActions();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [localSyncError, setLocalSyncError] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const { connected, lastSyncedAt, lastWebhookAt, lastSyncError, lastSyncErrorCode } = data.whoop;
  const usingFallbackEncryptionKey = whoopUsesFallbackEncryptionKey(data.whoop);
  const syncHealthStatus =
    lastSyncErrorCode === 'truncated'
      ? 'Truncated'
      : lastSyncError
        ? 'Sync issue'
        : 'Healthy';
  const oauth =
    whoopParam && Object.prototype.hasOwnProperty.call(OAUTH_MESSAGES, whoopParam)
      ? OAUTH_MESSAGES[whoopParam]
      : null;

  async function handleSync(mode: 'incremental' | 'backfill') {
    setFeedback(null);
    setLocalSyncError(null);
    const result = await syncWhoop(mode);
    if (result.ok) {
      const days = result.syncedDays ?? 0;
      const workouts = result.syncedWorkouts ?? 0;
      setFeedback({
        ok: true,
        text: `Synced ${days} ${plural(days, 'day', 'days')} and ${workouts} ${plural(workouts, 'workout', 'workouts')}.${result.truncated ? ' Some older pages hit the sync window cap — run Backfill 90 Days.' : ''}`,
      });
      return;
    }
    setLocalSyncError(syncErrorMessage(result.code, result.error || ''));
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    setFeedback(null);
    setLocalSyncError(null);
    const result = await disconnectWhoop();
    setDisconnecting(false);
    if (result.ok) {
      setConfirmDisconnect(false);
      setFeedback({ ok: true, text: 'WHOOP disconnected. Your synced history is still here.' });
    } else {
      setFeedback({ ok: false, text: result.error || 'Could not disconnect WHOOP.' });
    }
  }

  const incrementalBusy = syncing && syncMode === 'incremental';
  const backfillBusy = syncing && syncMode === 'backfill';
  const busy = syncing || disconnecting;
  const needsReconnect = lastSyncErrorCode === 'reconnect_required' || !connected;

  const status = lastSyncError
    ? { label: 'Sync issue', dot: 'bg-outline' }
    : connected
      ? { label: 'Connected', dot: 'bg-on-surface' }
      : { label: 'Disconnected', dot: 'bg-outline' };

  return (
    <section id="whoop-sync" aria-labelledby="whoop-sync-title" className={SECTION_CARD}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="whoop-sync-title" className={CARD_TITLE}>
            WHOOP Cloud Sync
          </h2>
          <p className={CARD_DESC}>Recovery, sleep, strain, and workouts from your WHOOP account.</p>
        </div>
        <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-outline-subtle bg-surface-container-low px-3 font-body text-[12px] leading-4 font-medium text-on-surface">
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${status.dot}`} />
          {status.label}
        </span>
      </header>

      {oauth ? (
        <div role={oauth.ok ? 'status' : 'alert'} className={`${ALERT_BOX} flex items-start justify-between gap-3`}>
          <p className="font-body text-[13px] leading-5 text-on-surface">{oauth.text}</p>
          <button
            type="button"
            onClick={() => router.replace('/settings', { scroll: false })}
            aria-label="Dismiss WHOOP connection message"
            className={`rounded-full p-1 text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {lastSyncError ? (
        <div role="alert" className={`${ALERT_BOX} flex flex-col gap-3`}>
          <p className="flex items-start gap-2.5 font-body text-[13px] leading-5 text-on-surface">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-on-surface-variant" aria-hidden="true" />
            <span>{syncErrorMessage(lastSyncErrorCode, lastSyncError)}</span>
          </p>
          <div>
            {needsReconnect ? (
              <a href="/api/whoop/connect" className={BTN_SECONDARY}>
                Reconnect WHOOP
              </a>
            ) : (
              <button
                type="button"
                onClick={() => void handleSync('incremental')}
                disabled={busy}
                className={BTN_SECONDARY}
              >
                {syncing ? 'Retrying…' : 'Retry sync'}
              </button>
            )}
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-4 border-t border-outline-subtle pt-4">
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <dt className={LABEL}>Last synced</dt>
            <dd className="font-mono text-[14px] tabular-nums text-on-surface">
              {formatLastSynced(lastSyncedAt, data.timezone)}
            </dd>
          </div>
          <div>
            <dt className={LABEL}>Last webhook</dt>
            <dd className="font-mono text-[14px] tabular-nums text-on-surface">
              {lastWebhookAt ? formatLastSynced(lastWebhookAt, data.timezone) : 'None yet'}
            </dd>
          </div>
          <div>
            <dt className={LABEL}>Health</dt>
            <dd className="font-mono text-[14px] tabular-nums text-on-surface">{syncHealthStatus}</dd>
          </div>
        </dl>
        {usingFallbackEncryptionKey ? (
          <span className="font-body text-[12px] leading-4 text-on-surface-muted">
            Using client-secret fallback key — set WHOOP_TOKEN_ENCRYPTION_KEY for rotation safety
          </span>
        ) : null}
        <button
          type="button"
          onClick={() => void handleSync('incremental')}
          disabled={busy || !connected}
          className={`${BTN_PRIMARY} self-start`}
        >
          <RefreshCw className={`h-4 w-4 ${incrementalBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
          {incrementalBusy ? 'Syncing…' : 'Sync now'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <a href="/api/whoop/connect" className={BTN_SECONDARY}>
          {connected ? 'Reconnect WHOOP' : 'Connect WHOOP'}
        </a>
        <button
          type="button"
          onClick={() => void handleSync('backfill')}
          disabled={busy || !connected}
          title="Pull the last 90 days of WHOOP history"
          className={BTN_QUIET}
        >
          {backfillBusy ? (
            <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <CalendarClock className="h-4 w-4" aria-hidden="true" />
          )}
          {backfillBusy ? 'Backfilling…' : 'Backfill 90 days'}
        </button>
        {connected && !confirmDisconnect ? (
          <button
            type="button"
            onClick={() => setConfirmDisconnect(true)}
            disabled={busy}
            className={`${BTN_QUIET} sm:ml-auto`}
          >
            Disconnect
          </button>
        ) : null}
      </div>

      {connected && confirmDisconnect ? (
        <div
          role="group"
          aria-label="Confirm WHOOP disconnect"
          className={`${ALERT_BOX} flex flex-wrap items-center justify-between gap-3`}
        >
          <p className="min-w-0 flex-1 font-body text-[13px] leading-5 text-on-surface-variant">
            Disconnect WHOOP? Your synced history in MalexOS will be kept.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmDisconnect(false)}
              disabled={disconnecting}
              className={BTN_QUIET}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              disabled={disconnecting}
              className={BTN_SECONDARY}
            >
              {disconnecting ? 'Disconnecting…' : 'Confirm disconnect'}
            </button>
          </div>
        </div>
      ) : null}

      <FeedbackLine
        feedback={feedback ?? (!lastSyncError && localSyncError ? { ok: false, text: localSyncError } : null)}
      />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Hydration & Profile                                                 */
/* ------------------------------------------------------------------ */

const BOTTLE_PRESETS = [350, 500, 750, 1000] as const;

const TIMEZONES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'America/New_York', label: 'Eastern Time (New York)' },
  { value: 'America/Chicago', label: 'Central Time (Chicago)' },
  { value: 'America/Denver', label: 'Mountain Time (Denver)' },
  { value: 'America/Phoenix', label: 'Arizona (Phoenix)' },
  { value: 'America/Los_Angeles', label: 'Pacific Time (Los Angeles)' },
  { value: 'America/Anchorage', label: 'Alaska (Anchorage)' },
  { value: 'Pacific/Honolulu', label: 'Hawaii (Honolulu)' },
  { value: 'America/Toronto', label: 'Toronto' },
  { value: 'America/Vancouver', label: 'Vancouver' },
  { value: 'America/Mexico_City', label: 'Mexico City' },
  { value: 'America/Sao_Paulo', label: 'São Paulo' },
  { value: 'UTC', label: 'UTC' },
  { value: 'Europe/London', label: 'London' },
  { value: 'Europe/Paris', label: 'Paris' },
  { value: 'Europe/Berlin', label: 'Berlin' },
  { value: 'Europe/Madrid', label: 'Madrid' },
  { value: 'Europe/Athens', label: 'Athens' },
  { value: 'Africa/Johannesburg', label: 'Johannesburg' },
  { value: 'Asia/Dubai', label: 'Dubai' },
  { value: 'Asia/Kolkata', label: 'India (Kolkata)' },
  { value: 'Asia/Singapore', label: 'Singapore' },
  { value: 'Asia/Hong_Kong', label: 'Hong Kong' },
  { value: 'Asia/Shanghai', label: 'Shanghai' },
  { value: 'Asia/Tokyo', label: 'Tokyo' },
  { value: 'Asia/Seoul', label: 'Seoul' },
  { value: 'Australia/Sydney', label: 'Sydney' },
  { value: 'Pacific/Auckland', label: 'Auckland' },
];

interface ProfileForm {
  display_name: string;
  water_bottle_ml: string;
  daily_water_goal_bottles: number;
  timezone: string;
  manifesto: string;
}

function toProfileForm(profile: Profile, fallbackTimezone: string): ProfileForm {
  return {
    display_name: profile.display_name ?? '',
    water_bottle_ml: String(profile.water_bottle_ml || 500),
    daily_water_goal_bottles: profile.daily_water_goal_bottles || 7,
    timezone: profile.timezone || fallbackTimezone,
    manifesto: profile.manifesto ?? '',
  };
}

function parseBottle(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 100 && n <= 2000 ? n : null;
}

function isPreset(raw: string): boolean {
  return BOTTLE_PRESETS.some((preset) => String(preset) === raw);
}

function validateProfile(form: ProfileForm): { patch: ProfileUpdateInput } | { error: string } {
  const displayName = form.display_name.trim();
  if (displayName.length < 1 || displayName.length > 60) {
    return { error: 'Display name must be between 1 and 60 characters.' };
  }
  const bottle = parseBottle(form.water_bottle_ml);
  if (bottle == null) return { error: 'Bottle size must be a whole number from 100 to 2000 ml.' };
  const goal = form.daily_water_goal_bottles;
  if (!Number.isInteger(goal) || goal < 1 || goal > 20) {
    return { error: 'Daily bottle goal must be between 1 and 20.' };
  }
  if (!isValidTimeZone(form.timezone)) return { error: 'Choose a valid timezone.' };
  const manifesto = form.manifesto.trim();
  if (manifesto.length > 280) return { error: 'Daily focus note must be 280 characters or fewer.' };

  return {
    patch: {
      display_name: displayName,
      water_bottle_ml: bottle,
      daily_water_goal_bottles: goal,
      timezone: form.timezone,
      manifesto,
    },
  };
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="font-body text-[12px] leading-4 text-on-surface-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function WeighInCard({ data }: { data: OSPayload }) {
  const { logBodyMetric } = useOSActions();
  const [weight, setWeight] = useState('');
  const [bodyFat, setBodyFat] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const recent = [...(data.bodyMetrics ?? [])]
    .sort((a, b) => (a.day_date < b.day_date ? 1 : a.day_date > b.day_date ? -1 : 0))
    .slice(0, 3);

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const weightValue = weight.trim() === '' ? null : Number(weight);
    const fatValue = bodyFat.trim() === '' ? null : Number(bodyFat);
    if (weightValue == null && fatValue == null) {
      setFeedback({ ok: false, text: 'Enter weight or body fat.' });
      return;
    }
    if (weightValue != null && (!Number.isFinite(weightValue) || weightValue <= 40 || weightValue >= 700)) {
      setFeedback({ ok: false, text: 'Weight must be between 40 and 700 lb.' });
      return;
    }
    if (fatValue != null && (!Number.isFinite(fatValue) || fatValue < 2 || fatValue > 70)) {
      setFeedback({ ok: false, text: 'Body fat must be between 2 and 70%.' });
      return;
    }
    const cleanNote = note.trim();
    if (cleanNote.length > 300) {
      setFeedback({ ok: false, text: 'Note must be 300 characters or fewer.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    const result = await logBodyMetric({
      day_date: data.todayDate,
      ...(weightValue != null ? { weight_lb: weightValue } : {}),
      ...(fatValue != null ? { body_fat_pct: fatValue } : {}),
      notes: cleanNote || null,
    });
    setSaving(false);
    if (!result.ok) {
      setFeedback({ ok: false, text: result.error || 'Could not log weigh-in.' });
      return;
    }
    setWeight('');
    setBodyFat('');
    setNote('');
    setFeedback({ ok: true, text: 'Weigh-in logged.' });
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-outline-subtle bg-surface-container-low p-4">
      <div className="flex flex-col gap-1">
        <h3 className={BLOCK_TITLE}>Weigh-in</h3>
        <p className={CARD_DESC}>Log today&apos;s weight. Body fat and a short note are optional.</p>
      </div>
      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field id="settings-weigh-weight" label="Weight (lb)">
            <input
              id="settings-weigh-weight"
              name="weight_lb"
              type="number"
              inputMode="decimal"
              step="0.1"
              min="40.1"
              max="699.9"
              autoComplete="off"
              value={weight}
              onChange={(event) => setWeight(event.target.value)}
              className={`${INPUT_NUM} min-h-11`}
            />
          </Field>
          <Field id="settings-weigh-fat" label="Body fat (%)">
            <input
              id="settings-weigh-fat"
              name="body_fat_pct"
              type="number"
              inputMode="decimal"
              step="0.1"
              min="2"
              max="70"
              autoComplete="off"
              placeholder="Optional"
              value={bodyFat}
              onChange={(event) => setBodyFat(event.target.value)}
              className={`${INPUT_NUM} min-h-11`}
            />
          </Field>
          <Field id="settings-weigh-note" label="Note">
            <input
              id="settings-weigh-note"
              name="notes"
              type="text"
              maxLength={300}
              autoComplete="off"
              placeholder="Optional"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              className={`${INPUT} min-h-11`}
            />
          </Field>
        </div>
        <button type="submit" disabled={saving} className={`${BTN_PRIMARY} self-start`}>
          {saving ? 'Logging…' : 'Log weigh-in'}
        </button>
        <FeedbackLine feedback={feedback} />
      </form>
      {recent.length > 0 ? (
        <ul className="flex flex-col divide-y divide-outline-subtle rounded-xl border border-outline-subtle bg-surface">
          {recent.map((row) => {
            const rowWeight = row.weight_lb != null ? Number(row.weight_lb) : null;
            const rowFat = row.body_fat_pct != null ? Number(row.body_fat_pct) : null;
            const source = row.source === 'whoop' ? 'whoop' : 'manual';
            return (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                <span className="font-mono text-[12px] leading-4 text-on-surface-variant tabular-nums">
                  {formatDateShort(row.day_date)}
                  {rowWeight != null && Number.isFinite(rowWeight) ? ` · ${rowWeight.toFixed(1)} lb` : ''}
                  {rowFat != null && Number.isFinite(rowFat) ? ` · ${rowFat.toFixed(1)}%` : ''}
                </span>
                <span className={MONO}>{source}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={CARD_DESC}>No weigh-ins logged yet.</p>
      )}
    </div>
  );
}

function ProfileCard({ data }: { data: OSPayload }) {
  const profile = data.profile;
  const fallbackTimezone = data.timezone;
  const { updateProfile } = useOSActions();
  const [draft, setDraft] = useState<Partial<ProfileForm>>({});
  const [customMode, setCustomMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const saved = toProfileForm(profile, fallbackTimezone);
  const form: ProfileForm = { ...saved, ...draft };
  const dirty = (Object.keys(draft) as Array<keyof ProfileForm>).some((key) => draft[key] !== saved[key]);

  function update<K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setFeedback(null);
  }

  function reset() {
    setDraft({});
    setCustomMode(false);
    setFeedback(null);
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !dirty) return;
    const result = validateProfile(form);
    if ('error' in result) {
      setFeedback({ ok: false, text: result.error });
      return;
    }
    setSaving(true);
    setFeedback(null);
    const response = await updateProfile(result.patch);
    setSaving(false);
    if (!response.ok) {
      setFeedback({ ok: false, text: response.error || 'Unable to save profile settings.' });
      return;
    }
    setDraft({});
    setCustomMode(false);
    setFeedback({ ok: true, text: 'Changes saved.' });
  }

  const showCustom = customMode || !isPreset(form.water_bottle_ml);
  const bottle = parseBottle(form.water_bottle_ml);
  const goal = form.daily_water_goal_bottles;

  const extraZones = Array.from(new Set([saved.timezone, form.timezone])).filter(
    (zone) => zone && !TIMEZONES.some((option) => option.value === zone),
  );

  const height = profile.height_in != null ? Number(profile.height_in) : null;
  const weight = profile.weight_lb != null ? Number(profile.weight_lb) : null;
  const maxHr = Number(profile.max_hr);
  const bodyStats = [
    { label: 'Height', value: formatHeightFeetInches(height) },
    { label: 'Weight', value: weight != null && Number.isFinite(weight) ? `${weight.toFixed(1)} lb` : '—' },
    { label: 'Max HR', value: Number.isFinite(maxHr) && maxHr > 0 ? `${Math.round(maxHr)} bpm` : '—' },
  ];

  const stepperButton = `inline-flex h-11 w-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low font-mono text-[16px] text-on-surface transition-colors duration-100 hover:border-outline hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;

  return (
    <section id="profile-goals" aria-labelledby="profile-goals-title" className={SECTION_CARD}>
      <header className="flex flex-col gap-1">
        <h2 id="profile-goals-title" className={CARD_TITLE}>
          Hydration &amp; Profile
        </h2>
        <p className={CARD_DESC}>Set up your water bottle and personal preferences.</p>
      </header>

      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-6">
        <fieldset disabled={saving} className="flex min-w-0 flex-col gap-6">
          <div className="flex flex-col gap-4 rounded-xl border border-outline-subtle bg-surface-container-low/60 p-4 sm:p-5">
            <h3 className={BLOCK_TITLE}>Hydration bottle setup</h3>

            <div className="flex flex-col gap-2">
              <span id="bottle-size-label" className={LABEL}>
                Bottle size
              </span>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby="bottle-size-label">
                {BOTTLE_PRESETS.map((preset) => {
                  const selected = !showCustom && form.water_bottle_ml === String(preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setCustomMode(false);
                        update('water_bottle_ml', String(preset));
                      }}
                      className={`inline-flex min-h-11 items-center justify-center rounded-full border px-4 font-mono text-[13px] tabular-nums transition-colors duration-100 ${FOCUS} ${
                        selected
                          ? 'border-primary bg-surface-container-high text-on-surface'
                          : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
                      }`}
                    >
                      {preset}ml
                    </button>
                  );
                })}
                <div className="flex items-center gap-2">
                  <label htmlFor="profile-bottle-custom" className="sr-only">
                    Custom bottle size in milliliters
                  </label>
                  <input
                    id="profile-bottle-custom"
                    name="water_bottle_ml"
                    type="number"
                    inputMode="numeric"
                    min={100}
                    max={2000}
                    step={1}
                    placeholder="Custom"
                    value={showCustom ? form.water_bottle_ml : ''}
                    onChange={(e) => {
                      setCustomMode(true);
                      update('water_bottle_ml', e.target.value);
                    }}
                    onBlur={() => {
                      if (form.water_bottle_ml.trim() === '') {
                        setCustomMode(false);
                        setDraft((prev) => {
                          const next = { ...prev };
                          delete next.water_bottle_ml;
                          return next;
                        });
                      }
                    }}
                    aria-invalid={showCustom && form.water_bottle_ml !== '' && bottle == null}
                    className={`min-h-11 w-28 rounded-lg border bg-surface-container-lowest/80 px-3 py-2 font-mono text-[16px] text-on-surface tabular-nums transition-colors duration-100 placeholder:text-on-surface-muted/60 focus:border-outline sm:text-[13px] ${FOCUS} ${
                      showCustom ? 'border-primary' : 'border-outline-subtle'
                    }`}
                  />
                  <span className={MONO} aria-hidden="true">
                    ml
                  </span>
                </div>
              </div>
              {showCustom ? <p className={MONO}>Custom size from 100 to 2000 ml</p> : null}
            </div>

            <div className="flex flex-col gap-2">
              <span id="bottle-goal-label" className={LABEL}>
                Daily bottle goal
              </span>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <div className="flex items-center gap-2" role="group" aria-labelledby="bottle-goal-label">
                  <button
                    type="button"
                    aria-label="Decrease daily bottle goal"
                    disabled={goal <= 1}
                    onClick={() => update('daily_water_goal_bottles', Math.max(1, goal - 1))}
                    className={stepperButton}
                  >
                    −
                  </button>
                  <output
                    aria-labelledby="bottle-goal-label"
                    aria-live="polite"
                    className="min-w-10 text-center font-headline text-[24px] leading-8 text-on-surface tabular-nums"
                  >
                    {goal}
                  </output>
                  <button
                    type="button"
                    aria-label="Increase daily bottle goal"
                    disabled={goal >= 20}
                    onClick={() => update('daily_water_goal_bottles', Math.min(20, goal + 1))}
                    className={stepperButton}
                  >
                    +
                  </button>
                </div>
                <p className="font-mono text-[13px] leading-5 text-on-surface-variant tabular-nums" aria-live="polite">
                  {bottle != null ? (
                    <>
                      {goal} × {bottle} ml ={' '}
                      <span className="text-water-cyan">{formatLiters(goal * bottle)} / day</span>
                    </>
                  ) : (
                    'Enter a bottle size from 100 to 2000 ml'
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <h3 className={BLOCK_TITLE}>Personal preferences</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field id="profile-display-name" label="Display name">
                <input
                  id="profile-display-name"
                  name="display_name"
                  type="text"
                  autoComplete="nickname"
                  required
                  maxLength={60}
                  value={form.display_name}
                  onChange={(e) => update('display_name', e.target.value)}
                  className={INPUT}
                />
              </Field>

              <Field id="profile-timezone" label="Timezone">
                <select
                  id="profile-timezone"
                  name="timezone"
                  value={form.timezone}
                  onChange={(e) => update('timezone', e.target.value)}
                  className={INPUT}
                >
                  {extraZones.map((zone) => (
                    <option key={zone} value={zone}>
                      {zone}
                    </option>
                  ))}
                  {TIMEZONES.map((zone) => (
                    <option key={zone.value} value={zone.value}>
                      {zone.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => update('timezone', getClientTimeZone())}
                  className={`inline-flex min-h-11 items-center self-start rounded-full border border-outline-subtle px-3 font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:border-outline hover:text-on-surface ${FOCUS}`}
                >
                  Use browser timezone
                </button>
              </Field>

              <div className="md:col-span-2">
                <Field
                  id="profile-manifesto"
                  label="Daily focus note"
                  hint="Shown quietly at the top of Home when set."
                >
                  <textarea
                    id="profile-manifesto"
                    name="manifesto"
                    rows={2}
                    maxLength={280}
                    placeholder="Optional"
                    aria-describedby="profile-manifesto-hint"
                    value={form.manifesto}
                    onChange={(e) => update('manifesto', e.target.value)}
                    className={`${INPUT} resize-y`}
                  />
                </Field>
              </div>
            </div>
          </div>
        </fieldset>

        <div className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-lowest/60 px-4 py-3.5">
          <h3 className={LABEL}>Synced from WHOOP</h3>
          <dl className="grid grid-cols-3 gap-3">
            {bodyStats.map((stat) => (
              <div key={stat.label} className="flex min-w-0 flex-col gap-0.5">
                <dt className="font-body text-[12px] text-on-surface-muted">{stat.label}</dt>
                <dd className="font-mono text-[16px] tabular-nums text-on-surface">{stat.value}</dd>
              </div>
            ))}
          </dl>
          <p className="font-body text-[12px] leading-4 text-on-surface-muted">
            Updated automatically from WHOOP body measurements.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-outline-subtle bg-surface-container-lowest/60 px-4 py-3.5">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h3 className={LABEL}>Latest body metric</h3>
            {data.bodyMetrics[0] ? (
              <p className="font-mono text-[13px] leading-5 text-on-surface-variant tabular-nums">
                {data.bodyMetrics[0].weight_lb != null && Number.isFinite(Number(data.bodyMetrics[0].weight_lb))
                  ? `${Number(data.bodyMetrics[0].weight_lb).toFixed(1)} lb`
                  : 'Weight —'}
                {' · '}
                {formatDateShort(data.bodyMetrics[0].day_date)}
              </p>
            ) : (
              <p className={CARD_DESC}>No body metrics recorded yet.</p>
            )}
          </div>
          <Link
            href="/charts"
            className={`inline-flex min-h-11 items-center font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
          >
            Body trend in Charts →
          </Link>
        </div>

        <div className={CARD_FOOTER}>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <FeedbackLine feedback={feedback} />
          </div>
          <div className="ml-auto flex items-center gap-2">
            {dirty && !saving ? (
              <button type="button" onClick={reset} className={BTN_QUIET}>
                Discard
              </button>
            ) : null}
            <button type="submit" disabled={!dirty || saving} className={BTN_PRIMARY}>
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      </form>

      <WeighInCard data={data} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Life OS                                                             */
/* ------------------------------------------------------------------ */

function horizonStatusLabel(status: Goal['status']): string {
  if (status === 'paused') return 'Paused';
  if (status === 'completed') return 'Completed';
  return status;
}

function handleRenameImeEnter(
  event: { key: string; nativeEvent: { isComposing: boolean }; preventDefault: () => void },
  onSubmit: () => void,
) {
  if (event.key !== 'Enter') return;
  if (event.nativeEvent.isComposing) {
    event.preventDefault();
    return;
  }
  event.preventDefault();
  onSubmit();
}

function LifeOSCard({ data }: { data: OSPayload }) {
  const { updateHabit, updateGoal, refresh } = useOSActions();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const travelUntil = data.profile.travel_until;
  const travelActive = Boolean(travelUntil && travelUntil >= data.todayDate);
  const [travelDate, setTravelDate] = useState(travelUntil && travelUntil >= data.todayDate ? travelUntil : data.todayDate);
  const [travelBusy, setTravelBusy] = useState(false);

  const openTasks = data.tasks.filter((task) => task.status === 'todo').length;
  const activeHabits = data.habits.filter((habit) => !habit.archived).length;
  const activeHorizons = data.goals.filter((goal) => goal.status === 'active').length;
  const archivedHabits = data.habits.filter((habit) => habit.archived);
  const inactiveGoals = data.goals.filter((goal) => goal.status !== 'active');

  async function restoreHabit(habit: Habit, name?: string) {
    setBusyId(habit.id);
    setFeedback(null);
    const result = await updateHabit(
      habit.id,
      name != null ? { name, archived: false } : { archived: false },
    );
    setBusyId(null);
    if (result.ok) {
      setRenameId(null);
      setRenameDraft('');
      setFeedback({ ok: true, text: `Restored ${result.habit?.name ?? name ?? habit.name}.` });
      return;
    }
    if (result.conflict) {
      setRenameId(habit.id);
      setRenameDraft((current) => (renameId === habit.id && current.trim() ? current : `${habit.name} (2)`));
      setFeedback({
        ok: false,
        text: result.error || 'An active habit with that name already exists.',
      });
      return;
    }
    setFeedback({ ok: false, text: result.error || 'Could not restore this habit.' });
  }

  async function renameAndRestore(habit: Habit) {
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setFeedback({ ok: false, text: 'Enter a habit name to restore.' });
      return;
    }
    await restoreHabit(habit, trimmed);
  }

  async function reopenGoal(goal: Goal) {
    setBusyId(goal.id);
    setFeedback(null);
    const result = await updateGoal(goal.id, { status: 'active' });
    setBusyId(null);
    if (result.ok) {
      setFeedback({ ok: true, text: `Reopened ${goal.title}.` });
      return;
    }
    setFeedback({ ok: false, text: result.error || 'Could not reopen this horizon.' });
  }

  async function patchTravel(
    body: { travel_until?: string | null; travel_from?: string | null },
    successText: string,
  ) {
    if (travelBusy) return;
    setTravelBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: await readError(res, 'Could not update travel mode.') });
        return;
      }
      await refresh(true);
      setFeedback({ ok: true, text: successText });
    } catch (err) {
      setFeedback({ ok: false, text: errorText(err, 'Could not update travel mode.') });
    } finally {
      setTravelBusy(false);
    }
  }

  function requireTravelEndDate(): string | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(travelDate) || travelDate < data.todayDate) {
      setFeedback({ ok: false, text: 'Choose a travel end date of today or later.' });
      return null;
    }
    return travelDate;
  }

  return (
    <section id="life-os" aria-labelledby="life-os-title" className={SECTION_CARD}>
      <header className="flex flex-col gap-1">
        <h2 id="life-os-title" className={CARD_TITLE}>
          Life OS
        </h2>
        <p className={CARD_DESC}>Tasks, habits, horizons, and recent focus.</p>
      </header>

      <div className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low/60 p-4 sm:p-5">
        <h3 className={BLOCK_TITLE}>Travel mode</h3>
        <p className={CARD_DESC}>
          Daily Protocol adherence pauses while travel mode is active.
          {travelActive && travelUntil ? ` Active through ${formatDateShort(travelUntil)}.` : ''}
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <label htmlFor="settings-travel-until" className={LABEL}>
              Travel until
            </label>
            <input
              id="settings-travel-until"
              type="date"
              min={data.todayDate}
              value={travelDate}
              disabled={travelBusy}
              onChange={(event) => setTravelDate(event.target.value)}
              className={INPUT_NUM}
            />
          </div>
          {travelActive ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const next = requireTravelEndDate();
                  if (!next) return;
                  void patchTravel(
                    { travel_until: next },
                    `Travel mode on through ${formatDateShort(next)}.`,
                  );
                }}
                disabled={travelBusy}
                className={BTN_SECONDARY}
              >
                {travelBusy ? 'Saving…' : 'Update end date'}
              </button>
              <button
                type="button"
                onClick={() =>
                  void patchTravel(
                    { travel_from: null, travel_until: null },
                    'Travel mode ended.',
                  )
                }
                disabled={travelBusy}
                className={BTN_SECONDARY}
              >
                {travelBusy ? 'Saving…' : 'End travel mode'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                const next = requireTravelEndDate();
                if (!next) return;
                void patchTravel(
                  { travel_until: next },
                  `Travel mode on through ${formatDateShort(next)}.`,
                );
              }}
              disabled={travelBusy}
              className={BTN_SECONDARY}
            >
              {travelBusy ? 'Saving…' : 'Enable travel mode'}
            </button>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <MetricTile
          label="Open tasks"
          value={openTasks}
          unit={plural(openTasks, 'task', 'tasks')}
          icon={<ListChecks className="h-[18px] w-[18px]" />}
        />
        <MetricTile
          label="Active habits"
          value={activeHabits}
          unit={plural(activeHabits, 'habit', 'habits')}
          icon={<Repeat className="h-[18px] w-[18px]" />}
        />
        <MetricTile
          label="Active horizons"
          value={activeHorizons}
          unit={plural(activeHorizons, 'horizon', 'horizons')}
          icon={<Target className="h-[18px] w-[18px]" />}
        />
        <MetricTile
          label="7d focus"
          value={formatMinutes(data.stats.weeklyFocusMinutes)}
          icon={<Timer className="h-[18px] w-[18px]" />}
        />
      </dl>

      <div className="flex flex-col gap-3">
        <h3 className={BLOCK_TITLE}>Archived habits</h3>
        {archivedHabits.length === 0 ? (
          <p className={CARD_DESC}>No archived habits.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-outline-subtle rounded-xl border border-outline-subtle bg-surface">
            {archivedHabits.map((habit) => {
              const renaming = renameId === habit.id;
              const busy = busyId === habit.id;
              return (
                <li key={habit.id} className="flex flex-col gap-3 px-3.5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="min-w-0 truncate font-body text-[14px] text-on-surface">{habit.name}</span>
                    {renaming ? null : (
                      <button
                        type="button"
                        onClick={() => void restoreHabit(habit)}
                        disabled={busyId != null}
                        className={BTN_SECONDARY}
                      >
                        {busy ? 'Restoring…' : 'Restore'}
                      </button>
                    )}
                  </div>
                  {renaming ? (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <label htmlFor={`restore-habit-${habit.id}`} className="sr-only">
                        New name for {habit.name}
                      </label>
                      <input
                        id={`restore-habit-${habit.id}`}
                        type="text"
                        autoComplete="off"
                        maxLength={80}
                        value={renameDraft}
                        onChange={(event) => setRenameDraft(event.target.value)}
                        onKeyDown={(event) =>
                          handleRenameImeEnter(event, () => {
                            void renameAndRestore(habit);
                          })
                        }
                        className={INPUT}
                      />
                      <button
                        type="button"
                        onClick={() => void renameAndRestore(habit)}
                        disabled={busyId != null}
                        className={BTN_SECONDARY}
                      >
                        {busy ? 'Restoring…' : 'Rename & restore'}
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <h3 className={BLOCK_TITLE}>Paused &amp; completed horizons</h3>
        {inactiveGoals.length === 0 ? (
          <p className={CARD_DESC}>No paused or completed horizons.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-outline-subtle rounded-xl border border-outline-subtle bg-surface">
            {inactiveGoals.map((goal) => {
              const busy = busyId === goal.id;
              return (
                <li key={goal.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate font-body text-[14px] text-on-surface">{goal.title}</span>
                    <span className={MONO}>{horizonStatusLabel(goal.status)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void reopenGoal(goal)}
                    disabled={busyId != null}
                    className={BTN_SECONDARY}
                  >
                    {busy ? 'Reopening…' : 'Reopen'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <FocusTimerAlertsBlock />
      <VaultWebClipperBlock />

      <FeedbackLine feedback={feedback} />

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-outline-subtle pt-4">
        <Link
          href="/today"
          className={`inline-flex min-h-11 items-center font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
        >
          Open Lock-In →
        </Link>
        <Link
          href="/journal?tab=saved"
          className={`inline-flex min-h-11 items-center font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
        >
          Saved Links →
        </Link>
        <Link
          href="/journal?view=review"
          className={`inline-flex min-h-11 items-center font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
        >
          Weekly Review →
        </Link>
      </footer>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Recurring Commitments                                               */
/* ------------------------------------------------------------------ */

const COMMITMENT_CADENCES: Array<{ value: CommitmentCadence; label: string; suffix: string }> = [
  { value: 'weekly', label: 'Weekly', suffix: 'wk' },
  { value: 'monthly', label: 'Monthly', suffix: 'mo' },
  { value: 'quarterly', label: 'Quarterly', suffix: 'qtr' },
  { value: 'yearly', label: 'Yearly', suffix: 'yr' },
];

const COMMITMENT_CATEGORIES: Array<{ value: CommitmentCategory; label: string }> = [
  { value: 'health', label: 'Health' },
  { value: 'tools', label: 'Tools' },
  { value: 'housing', label: 'Housing' },
  { value: 'learning', label: 'Learning' },
  { value: 'domains', label: 'Domains' },
  { value: 'life', label: 'Life' },
];

function isCommitmentCadence(value: string): value is CommitmentCadence {
  return COMMITMENT_CADENCES.some((item) => item.value === value);
}

function isCommitmentCategory(value: string): value is CommitmentCategory {
  return COMMITMENT_CATEGORIES.some((item) => item.value === value);
}

function formatUsdFromCents(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}

function monthlyEquivalentCents(amountCents: number, cadence: string): number {
  if (cadence === 'weekly') return (amountCents * 52) / 12;
  if (cadence === 'quarterly') return amountCents / 3;
  if (cadence === 'yearly') return amountCents / 12;
  return amountCents;
}

function cadenceSuffix(cadence: string): string {
  return COMMITMENT_CADENCES.find((item) => item.value === cadence)?.suffix ?? cadence;
}

function categoryLabel(category: string): string {
  return COMMITMENT_CATEGORIES.find((item) => item.value === category)?.label ?? category;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function addCalendarMonths(dayDate: string, months: number): string {
  const [year, month, day] = dayDate.split('-').map(Number);
  if (!year || !month || !day) return dayDate;
  const cursor = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).getUTCDate();
  const clamped = Math.min(day, lastDay);
  return `${cursor.getUTCFullYear()}-${pad2(cursor.getUTCMonth() + 1)}-${pad2(clamped)}`;
}

function advanceDueDate(dayDate: string, cadence: string): string {
  if (cadence === 'weekly') return shiftDayDate(dayDate, 7);
  if (cadence === 'quarterly') return addCalendarMonths(dayDate, 3);
  if (cadence === 'yearly') return addCalendarMonths(dayDate, 12);
  return addCalendarMonths(dayDate, 1);
}

function CommitmentsCard({ data }: { data: OSPayload }) {
  const { createCommitment, updateCommitment, deleteCommitment } = useOSActions();
  const [formOpen, setFormOpen] = useState(false);
  const [inactiveOpen, setInactiveOpen] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [cadence, setCadence] = useState<CommitmentCadence>('monthly');
  const [category, setCategory] = useState<CommitmentCategory>('tools');
  const [nextDue, setNextDue] = useState(data.todayDate);
  const [notes, setNotes] = useState('');

  const commitments = data.commitments ?? [];
  const active = commitments.filter((row) => row.status === 'active');
  const inactive = commitments.filter((row) => row.status !== 'active');
  const monthlyBurnCents = active.reduce(
    (sum, row) => sum + monthlyEquivalentCents(row.amount_cents, row.cadence),
    0,
  );
  const dueHorizon = shiftDayDate(data.todayDate, 7);
  const dueIn7d = active.filter((row) => row.next_due_date <= dueHorizon).length;

  function resetForm() {
    setName('');
    setAmount('');
    setCadence('monthly');
    setCategory('tools');
    setNextDue(data.todayDate);
    setNotes('');
  }

  async function handleCreate(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const trimmed = name.trim();
    const dollars = Number(amount);
    if (trimmed.length < 1 || trimmed.length > 120) {
      setFeedback({ ok: false, text: 'Commitment name must be between 1 and 120 characters.' });
      return;
    }
    if (!Number.isFinite(dollars) || dollars < 0) {
      setFeedback({ ok: false, text: 'Enter a valid amount in dollars.' });
      return;
    }
    const amountCents = Math.round(dollars * 100);
    if (amountCents > 100000000) {
      setFeedback({ ok: false, text: 'Amount is too large.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDue)) {
      setFeedback({ ok: false, text: 'Choose a valid next due date.' });
      return;
    }
    const cleanNotes = notes.trim();
    if (cleanNotes.length > 500) {
      setFeedback({ ok: false, text: 'Note must be 500 characters or fewer.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    const result = await createCommitment({
      name: trimmed,
      amount_cents: amountCents,
      cadence,
      category,
      next_due_date: nextDue,
      notes: cleanNotes || null,
    });
    setSaving(false);
    if (!result.ok) {
      setFeedback({ ok: false, text: result.error || 'Could not add this commitment.' });
      return;
    }
    resetForm();
    setFormOpen(false);
    setFeedback({ ok: true, text: `Added ${trimmed}.` });
  }

  async function patchCommitment(row: Commitment, patch: Parameters<typeof updateCommitment>[1], okText: string) {
    setBusyId(row.id);
    setFeedback(null);
    setMenuId(null);
    const result = await updateCommitment(row.id, patch);
    setBusyId(null);
    if (!result.ok) {
      setFeedback({ ok: false, text: result.error || 'Could not update this commitment.' });
      return;
    }
    setFeedback({ ok: true, text: okText });
  }

  async function handleDelete(row: Commitment) {
    setBusyId(row.id);
    setFeedback(null);
    const result = await deleteCommitment(row.id);
    setBusyId(null);
    setConfirmDeleteId(null);
    setMenuId(null);
    if (!result.ok) {
      setFeedback({ ok: false, text: result.error || 'Could not delete this commitment.' });
      return;
    }
    setFeedback({ ok: true, text: `Deleted ${row.name}.` });
  }

  function renderRow(row: Commitment) {
    const monthly = monthlyEquivalentCents(row.amount_cents, row.cadence);
    const menuOpen = menuId === row.id;
    const confirming = confirmDeleteId === row.id;
    const busy = busyId === row.id;
    return (
      <li key={row.id} className="flex min-h-11 flex-col gap-2 px-3.5 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-body text-[14px] text-on-surface">{row.name}</span>
              <span className="rounded-full border border-outline-subtle bg-surface-container-low px-2 py-0.5 font-body text-[11px] text-on-surface-muted">
                {categoryLabel(row.category)}
              </span>
              {row.status !== 'active' ? (
                <span className="font-body text-[11px] text-on-surface-muted">
                  {row.status === 'paused' ? 'Paused' : 'Canceled'}
                </span>
              ) : null}
            </div>
            <p className="font-mono text-[12px] tabular-nums text-on-surface-variant">
              {formatUsdFromCents(row.amount_cents)} / {cadenceSuffix(row.cadence)}
              {' · '}
              {formatUsdFromCents(Math.round(monthly))}/mo equiv
            </p>
            <p className={MONO}>Next due · {formatDateShort(row.next_due_date)}</p>
            {row.notes ? <p className="font-body text-[12px] text-on-surface-muted">{row.notes}</p> : null}
          </div>
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={`Actions for ${row.name}`}
              disabled={busyId != null}
              onClick={() => {
                setConfirmDeleteId(null);
                setMenuId((current) => (current === row.id ? null : row.id));
              }}
              className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
            >
              ⋯
            </button>
            {menuOpen ? (
              <div
                role="menu"
                className="absolute right-0 z-10 mt-1 flex min-w-[12.5rem] flex-col rounded-xl border border-outline-subtle bg-surface p-1.5"
              >
                {row.status === 'active' ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={`${BTN_QUIET} justify-start`}
                    onClick={() =>
                      void patchCommitment(
                        row,
                        { next_due_date: advanceDueDate(row.next_due_date, row.cadence) },
                        `Marked ${row.name} paid.`,
                      )
                    }
                  >
                    Mark paid + advance date
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  className={`${BTN_QUIET} justify-start`}
                  onClick={() =>
                    void patchCommitment(
                      row,
                      { status: row.status === 'paused' || row.status === 'canceled' ? 'active' : 'paused' },
                      row.status === 'paused' || row.status === 'canceled'
                        ? `Resumed ${row.name}.`
                        : `Paused ${row.name}.`,
                    )
                  }
                >
                  {row.status === 'paused' || row.status === 'canceled' ? 'Resume' : 'Pause'}
                </button>
                {row.status !== 'canceled' ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={`${BTN_QUIET} justify-start`}
                    onClick={() => void patchCommitment(row, { status: 'canceled' }, `Canceled ${row.name}.`)}
                  >
                    Cancel
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  className={`${BTN_QUIET} justify-start`}
                  onClick={() => {
                    setMenuId(null);
                    setConfirmDeleteId(row.id);
                  }}
                >
                  Delete
                </button>
              </div>
            ) : null}
          </div>
        </div>
        {confirming ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={BTN_SECONDARY}
              disabled={busy}
              onClick={() => void handleDelete(row)}
            >
              {busy ? 'Deleting…' : 'Confirm delete'}
            </button>
            <button type="button" className={BTN_QUIET} disabled={busy} onClick={() => setConfirmDeleteId(null)}>
              Keep
            </button>
          </div>
        ) : null}
      </li>
    );
  }

  return (
    <section id="commitments" aria-labelledby="commitments-title" className={SECTION_CARD}>
      <header className="flex flex-col gap-1">
        <h2 id="commitments-title" className={CARD_TITLE}>
          Commitments
        </h2>
        <p className={CARD_DESC}>Recurring spend, due dates, and monthly burn.</p>
      </header>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1 rounded-2xl border border-outline-subtle bg-surface-container-low p-4">
          <dt className={LABEL}>Monthly burn</dt>
          <dd className="font-mono text-[20px] tabular-nums text-on-surface">
            {formatUsdFromCents(Math.round(monthlyBurnCents))}
          </dd>
        </div>
        <div className="flex flex-col gap-1 rounded-2xl border border-outline-subtle bg-surface-container-low p-4">
          <dt className={LABEL}>Annualized burn</dt>
          <dd className="font-mono text-[20px] tabular-nums text-on-surface">
            {formatUsdFromCents(Math.round(monthlyBurnCents * 12))}
          </dd>
        </div>
        <div className="flex flex-col gap-1 rounded-2xl border border-outline-subtle bg-surface-container-low p-4">
          <dt className={LABEL}>Due in 7d</dt>
          <dd className="font-mono text-[20px] tabular-nums text-on-surface">{dueIn7d}</dd>
        </div>
      </dl>

      {active.length === 0 ? (
        <p className={CARD_DESC}>No active commitments yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-outline-subtle rounded-xl border border-outline-subtle bg-surface">
          {active.map((row) => renderRow(row))}
        </ul>
      )}

      {inactive.length > 0 ? (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            className={`${BTN_QUIET} self-start`}
            aria-expanded={inactiveOpen}
            onClick={() => setInactiveOpen((current) => !current)}
          >
            {inactiveOpen ? 'Hide paused & canceled' : `Paused & canceled (${inactive.length})`}
          </button>
          {inactiveOpen ? (
            <ul className="flex flex-col divide-y divide-outline-subtle rounded-xl border border-outline-subtle bg-surface">
              {inactive.map((row) => renderRow(row))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {formOpen ? (
        <form
          onSubmit={(event) => void handleCreate(event)}
          noValidate
          className="flex flex-col gap-4 rounded-xl border border-outline-subtle bg-surface-container-low p-4"
        >
          <h3 className={BLOCK_TITLE}>Add commitment</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="commitment-name" label="Name">
              <input
                id="commitment-name"
                type="text"
                maxLength={120}
                placeholder="WHOOP Membership"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={INPUT}
              />
            </Field>
            <Field id="commitment-amount" label="Amount ($)">
              <input
                id="commitment-amount"
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, '').slice(0, 10))}
                className={INPUT_NUM}
              />
            </Field>
            <Field id="commitment-cadence" label="Cadence">
              <select
                id="commitment-cadence"
                value={cadence}
                onChange={(e) => {
                  if (isCommitmentCadence(e.target.value)) setCadence(e.target.value);
                }}
                className={INPUT}
              >
                {COMMITMENT_CADENCES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="commitment-category" label="Category">
              <select
                id="commitment-category"
                value={category}
                onChange={(e) => {
                  if (isCommitmentCategory(e.target.value)) setCategory(e.target.value);
                }}
                className={INPUT}
              >
                {COMMITMENT_CATEGORIES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="commitment-due" label="Next due date">
              <input
                id="commitment-due"
                type="date"
                value={nextDue}
                onChange={(e) => setNextDue(e.target.value)}
                className={INPUT}
              />
            </Field>
            <Field id="commitment-notes" label="Note (optional)">
              <input
                id="commitment-notes"
                type="text"
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className={INPUT}
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={saving} className={BTN_PRIMARY}>
              {saving ? 'Saving…' : 'Add commitment'}
            </button>
            <button
              type="button"
              className={BTN_QUIET}
              disabled={saving}
              onClick={() => {
                setFormOpen(false);
                setFeedback(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          className={`${BTN_SECONDARY} self-start`}
          onClick={() => {
            setFormOpen(true);
            setNextDue(data.todayDate);
            setFeedback(null);
          }}
        >
          + Add commitment
        </button>
      )}

      <FeedbackLine feedback={feedback} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Exercises & Data                                                    */
/* ------------------------------------------------------------------ */

const EQUIPMENT_OPTIONS = Object.keys(EQUIPMENT_LABELS) as EquipmentType[];
const MUSCLE_OPTIONS = Object.keys(MUSCLE_LABELS) as MuscleGroup[];

function equipmentLabel(value: string): string {
  return EQUIPMENT_LABELS[value as EquipmentType] ?? value;
}

function muscleLabel(value: string): string {
  return MUSCLE_LABELS[value as MuscleGroup] ?? value;
}

interface ExerciseForm {
  name: string;
  equipment: EquipmentType;
  primary_muscle: MuscleGroup;
  default_sets: string;
  default_reps: string;
  weighted: boolean;
  cue: string;
}

const EMPTY_EXERCISE: ExerciseForm = {
  name: '',
  equipment: 'dumbbells',
  primary_muscle: 'chest',
  default_sets: '3',
  default_reps: '8-12',
  weighted: true,
  cue: '',
};

function MetricTile({
  label,
  value,
  unit,
  icon,
}: {
  label: string;
  value: number | string;
  unit?: string;
  icon: ReactNode;
}) {
  return (
    <div className="relative flex flex-col gap-1 rounded-xl border border-outline-subtle bg-surface-container-low/60 p-4 pr-12">
      <dt className={LABEL}>{label}</dt>
      <dd className="font-mono text-[14px] leading-5 text-on-surface tabular-nums">
        {value}
        {unit ? ` ${unit}` : ''}
        <span className="absolute top-1/2 right-4 -translate-y-1/2 text-on-surface-muted" aria-hidden="true">
          {icon}
        </span>
      </dd>
    </div>
  );
}

function DeleteButton({
  name,
  confirming,
  busy,
  disabled,
  onRequest,
  onConfirm,
  onCancel,
}: {
  name: string;
  confirming: boolean;
  busy: boolean;
  disabled: boolean;
  onRequest: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const base = `inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 py-1 font-body text-[12px] font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
  if (confirming) {
    return (
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          aria-label={`Confirm delete ${name}`}
          className={`${base} border-primary bg-primary text-on-primary hover:opacity-90`}
        >
          {busy ? 'Deleting…' : 'Confirm'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className={`${base} border-outline-subtle text-on-surface-variant hover:text-on-surface`}
        >
          Cancel
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onRequest}
      disabled={disabled}
      aria-label={`Delete ${name}`}
      className={`${base} shrink-0 border-outline-subtle text-on-surface-muted hover:border-outline hover:text-on-surface`}
    >
      <Trash className="h-3.5 w-3.5" aria-hidden="true" />
      Delete
    </button>
  );
}

function ExercisesDataCard({ data }: { data: OSPayload }) {
  const { refresh } = useOSActions();
  const [open, setOpen] = useState(false);
  const [exercise, setExercise] = useState<ExerciseForm>(EMPTY_EXERCISE);
  const [adding, setAdding] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreBackup, setRestoreBackup] = useState<Record<string, unknown> | null>(null);
  const [restoreCounts, setRestoreCounts] = useState<Array<{ table: string; count: number }>>([]);
  const [restoreTotalRows, setRestoreTotalRows] = useState(0);
  const [restoreWarnings, setRestoreWarnings] = useState<string[]>([]);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreFeedback, setRestoreFeedback] = useState<Feedback | null>(null);
  const [digestCopied, setDigestCopied] = useState(false);
  const [digestError, setDigestError] = useState<string | null>(null);
  const [deletedOpen, setDeletedOpen] = useState(false);
  const [deletedItems, setDeletedItems] = useState<
    Array<{ entity: 'daily_entry' | 'vault_item' | 'workout_session'; id: string; label: string; deletedAt: string }>
  >([]);
  const [deletedLoading, setDeletedLoading] = useState(false);
  const [deletedError, setDeletedError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const deletedFetchControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      deletedFetchControllerRef.current?.abort();
      deletedFetchControllerRef.current = null;
    };
  }, []);
  const lastExportRaw = useSyncExternalStore(
    subscribeLastExport,
    getLastExportSnapshot,
    getLastExportServerSnapshot,
  );
  const lastExportAt = lastExportRaw || null;

  function recordLocalExport() {
    const iso = new Date().toISOString();
    try {
      window.localStorage.setItem(LAST_EXPORT_KEY, iso);
      window.dispatchEvent(new Event(LAST_EXPORT_EVENT));
    } catch {
      // Local backup reminder is best-effort if storage is unavailable.
    }
  }

  const customExercises = data.customExercises;
  const userTemplates = data.workoutTemplates.filter((t) => !t.isBuiltIn);
  const syncedDays = new Set(
    data.allHistoryMetrics.filter(isSubstantiveWhoopDay).map((metric) => metric.day_date),
  ).size;
  const journalDays = data.dailyEntries.filter(
    (entry) =>
      (entry.journal_markdown ?? '').trim() !== '' ||
      (entry.quick_notes ?? []).length > 0 ||
      entry.day_rating != null,
  ).length;
  const busy = adding || deletingId != null;

  function patchExercise<K extends keyof ExerciseForm>(key: K, value: ExerciseForm[K]) {
    setExercise((prev) => ({ ...prev, [key]: value }));
  }

  async function handleAdd(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const name = exercise.name.trim();
    const sets = Number(exercise.default_sets);
    const reps = exercise.default_reps.trim();
    const cue = exercise.cue.trim();

    if (name.length < 2 || name.length > 100) {
      setFeedback({ ok: false, text: 'Exercise name must be between 2 and 100 characters.' });
      return;
    }
    if (!Number.isInteger(sets) || sets < 1 || sets > 20) {
      setFeedback({ ok: false, text: 'Default sets must be a whole number from 1 to 20.' });
      return;
    }
    if (reps.length < 1 || reps.length > 24) {
      setFeedback({ ok: false, text: 'Default reps must be between 1 and 24 characters.' });
      return;
    }
    if (cue.length > 240) {
      setFeedback({ ok: false, text: 'Cue must be 240 characters or fewer.' });
      return;
    }

    setAdding(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/exercises', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          equipment: exercise.equipment,
          primary_muscle: exercise.primary_muscle,
          default_sets: sets,
          default_reps: reps,
          weighted: exercise.weighted,
          cue,
        }),
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: await readError(res, 'Unable to add exercise.') });
        return;
      }
      await refresh();
      setExercise(EMPTY_EXERCISE);
      setFeedback({ ok: true, text: `Added ${name} to your library.` });
    } catch (err) {
      setFeedback({ ok: false, text: errorText(err, 'Unable to add exercise.') });
    } finally {
      setAdding(false);
    }
  }

  async function handleDelete(kind: 'exercises' | 'templates', id: string, name: string) {
    if (busy) return;
    setDeletingId(id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/${kind}?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) {
        setFeedback({ ok: false, text: await readError(res, `Unable to delete ${name}.`) });
        return;
      }
      await refresh();
      setFeedback({ ok: true, text: `Deleted ${name}.` });
    } catch (err) {
      setFeedback({ ok: false, text: errorText(err, `Unable to delete ${name}.`) });
    } finally {
      setDeletingId(null);
      setConfirmId(null);
    }
  }

  function resetRestore() {
    setRestoreBackup(null);
    setRestoreCounts([]);
    setRestoreTotalRows(0);
    setRestoreWarnings([]);
    setRestoreFeedback(null);
  }

  async function handleRestoreFile(file: File | undefined) {
    if (!file || restoreBusy) return;
    resetRestore();
    setRestoreBusy(true);
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (!isRecord(parsed)) {
        setRestoreFeedback({ ok: false, text: 'Choose a MalexOS JSON backup file.' });
        return;
      }
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun: true, backup: parsed }),
      });
      const json: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message =
          isRecord(json) && typeof json.error === 'string' ? json.error : 'Could not read this backup.';
        setRestoreFeedback({ ok: false, text: message });
        return;
      }
      const counts = readCountRows(isRecord(json) ? (json.counts ?? json.tables) : null);
      const totalRows = readTotalRows(isRecord(json) ? json.totalRows : null, counts);
      setRestoreBackup(parsed);
      setRestoreCounts(counts);
      setRestoreTotalRows(totalRows);
      setRestoreFeedback({
        ok: true,
        text: `Dry run · ${totalRows} ${plural(totalRows, 'row', 'rows')} ready to restore.`,
      });
    } catch (err) {
      setRestoreFeedback({
        ok: false,
        text: err instanceof SyntaxError ? 'That file is not valid JSON.' : errorText(err, 'Could not read this backup.'),
      });
    } finally {
      setRestoreBusy(false);
    }
  }

  async function handleConfirmRestore() {
    if (!restoreBackup || restoreBusy) return;
    setRestoreBusy(true);
    setRestoreFeedback(null);
    try {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun: false, backup: restoreBackup }),
      });
      const json: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message =
          isRecord(json) && typeof json.error === 'string' ? json.error : 'Could not restore this backup.';
        setRestoreFeedback({ ok: false, text: message });
        return;
      }
      const restored = readCountRows(isRecord(json) ? json.restored : null);
      const restoredTotal = restored.reduce((sum, row) => sum + row.count, 0);
      const warnings = readWarnings(isRecord(json) ? json.warnings : null);
      setRestoreCounts(restored);
      setRestoreTotalRows(restoredTotal);
      setRestoreWarnings(warnings);
      setRestoreBackup(null);
      await refreshOS(refresh);
      setRestoreFeedback({
        ok: true,
        text: `Restored ${restoredTotal} ${plural(restoredTotal, 'row', 'rows')}.`,
      });
    } catch (err) {
      setRestoreFeedback({ ok: false, text: errorText(err, 'Could not restore this backup.') });
    } finally {
      setRestoreBusy(false);
    }
  }

  return (
    <section id="exercises-data" aria-labelledby="exercises-data-title" className={SECTION_CARD}>
      <header className="flex flex-col gap-1">
        <h2 id="exercises-data-title" className={CARD_TITLE}>
          Exercises &amp; Data
        </h2>
        <p className={CARD_DESC}>Custom movement library, workout templates, and data exports.</p>
      </header>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <MetricTile
          label="Custom exercises"
          value={customExercises.length}
          unit={plural(customExercises.length, 'movement', 'movements')}
          icon={<Dumbbell className="h-[18px] w-[18px]" />}
        />
        <MetricTile
          label="Saved templates"
          value={userTemplates.length}
          unit={plural(userTemplates.length, 'template', 'templates')}
          icon={<ListChecks className="h-[18px] w-[18px]" />}
        />
        <MetricTile
          label="Synced WHOOP days"
          value={syncedDays}
          unit={plural(syncedDays, 'day', 'days')}
          icon={<Activity className="h-[18px] w-[18px]" />}
        />
        <MetricTile
          label="Journal days"
          value={journalDays}
          unit={plural(journalDays, 'day', 'days')}
          icon={<BookOpen className="h-[18px] w-[18px]" />}
        />
      </dl>

      <div className="flex flex-col gap-3">
        <button
          type="button"
          onClick={() => {
            setOpen((prev) => !prev);
            setConfirmId(null);
          }}
          aria-expanded={open}
          aria-controls="library-drawer"
          className={`${BTN_SECONDARY} self-start`}
        >
          {open ? 'Close library' : 'Manage library'}
          <ChevronDown
            className={`h-4 w-4 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>

        <div
          id="library-drawer"
          hidden={!open}
          className="rounded-xl border border-outline-subtle bg-surface-container-low/60 p-4 sm:p-5"
        >
          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-3">
              <h3 className={BLOCK_TITLE}>Custom exercises</h3>
              {customExercises.length === 0 ? (
                <p className={CARD_DESC}>No custom exercises yet.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-outline-subtle rounded-xl border border-outline-subtle bg-surface">
                  {customExercises.map((ex) => (
                    <li key={ex.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate font-body text-[14px] text-on-surface">{ex.name}</span>
                        <span className={MONO}>
                          {muscleLabel(ex.primary_muscle)} · {equipmentLabel(ex.equipment)} · {ex.default_sets} ×{' '}
                          {ex.default_reps}
                          {ex.weighted ? '' : ' · Bodyweight'}
                        </span>
                      </div>
                      <DeleteButton
                        name={ex.name}
                        confirming={confirmId === ex.id}
                        busy={deletingId === ex.id}
                        disabled={busy}
                        onRequest={() => setConfirmId(ex.id)}
                        onConfirm={() => void handleDelete('exercises', ex.id, ex.name)}
                        onCancel={() => setConfirmId(null)}
                      />
                    </li>
                  ))}
                </ul>
              )}

              <form
                onSubmit={(event) => void handleAdd(event)}
                noValidate
                aria-labelledby="add-exercise-title"
                className="flex flex-col gap-4 rounded-xl border border-outline-subtle bg-surface p-4"
              >
                <h4 id="add-exercise-title" className="font-body text-[13px] font-medium text-on-surface">
                  Add custom exercise
                </h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Field id="exercise-name" label="Exercise name">
                      <input
                        id="exercise-name"
                        name="name"
                        type="text"
                        required
                        minLength={2}
                        maxLength={100}
                        value={exercise.name}
                        onChange={(e) => patchExercise('name', e.target.value)}
                        className={INPUT}
                      />
                    </Field>
                  </div>
                  <Field id="exercise-equipment" label="Equipment">
                    <select
                      id="exercise-equipment"
                      name="equipment"
                      value={exercise.equipment}
                      onChange={(e) => {
                        const next = e.target.value as EquipmentType;
                        setExercise((prev) => ({
                          ...prev,
                          equipment: next,
                          weighted: next !== 'bodyweight',
                        }));
                      }}
                      className={INPUT}
                    >
                      {EQUIPMENT_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {EQUIPMENT_LABELS[opt]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field id="exercise-muscle" label="Primary muscle">
                    <select
                      id="exercise-muscle"
                      name="primary_muscle"
                      value={exercise.primary_muscle}
                      onChange={(e) => patchExercise('primary_muscle', e.target.value as MuscleGroup)}
                      className={INPUT}
                    >
                      {MUSCLE_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {MUSCLE_LABELS[opt]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field id="exercise-sets" label="Default sets">
                    <input
                      id="exercise-sets"
                      name="default_sets"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={20}
                      step={1}
                      required
                      value={exercise.default_sets}
                      onChange={(e) => patchExercise('default_sets', e.target.value)}
                      className={INPUT_NUM}
                    />
                  </Field>
                  <Field id="exercise-reps" label="Default reps">
                    <input
                      id="exercise-reps"
                      name="default_reps"
                      type="text"
                      required
                      maxLength={24}
                      value={exercise.default_reps}
                      onChange={(e) => patchExercise('default_reps', e.target.value)}
                      className={INPUT_NUM}
                    />
                  </Field>
                  <div className="sm:col-span-2">
                    <Field id="exercise-cue" label="Form cue (optional)">
                      <input
                        id="exercise-cue"
                        name="cue"
                        type="text"
                        maxLength={240}
                        value={exercise.cue}
                        onChange={(e) => patchExercise('cue', e.target.value)}
                        className={INPUT}
                      />
                    </Field>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <input
                      id="exercise-weighted"
                      name="weighted"
                      type="checkbox"
                      checked={exercise.weighted}
                      onChange={(e) => patchExercise('weighted', e.target.checked)}
                      className={`h-4 w-4 ${FOCUS}`}
                    />
                    <label htmlFor="exercise-weighted" className="font-body text-[13px] text-on-surface-variant">
                      Tracks added weight
                    </label>
                  </div>
                  <button type="submit" disabled={busy} className={BTN_SECONDARY}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {adding ? 'Adding…' : 'Add exercise'}
                  </button>
                </div>
              </form>
            </div>

            <div className="flex flex-col gap-3 border-t border-outline-subtle pt-5">
              <h3 className={BLOCK_TITLE}>Custom workout templates</h3>
              {userTemplates.length === 0 ? (
                <p className={CARD_DESC}>
                  No custom templates yet. Save one from the{' '}
                  <Link href="/workout" className={`rounded text-on-surface underline underline-offset-2 ${FOCUS}`}>
                    Workout
                  </Link>{' '}
                  page.
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-outline-subtle rounded-xl border border-outline-subtle bg-surface">
                  {userTemplates.map((tpl) => (
                    <li key={tpl.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate font-body text-[14px] text-on-surface">{tpl.name}</span>
                        <span className={MONO}>
                          {tpl.exercises.length} {plural(tpl.exercises.length, 'exercise', 'exercises')}
                          {tpl.focus ? ` · ${tpl.focus}` : ''}
                        </span>
                      </div>
                      <DeleteButton
                        name={tpl.name}
                        confirming={confirmId === tpl.id}
                        busy={deletingId === tpl.id}
                        disabled={busy}
                        onRequest={() => setConfirmId(tpl.id)}
                        onConfirm={() => void handleDelete('templates', tpl.id, tpl.name)}
                        onCancel={() => setConfirmId(null)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>

        <FeedbackLine feedback={feedback} />
      </div>

      <footer className="flex flex-col gap-4 border-t border-outline-subtle pt-5">
        <h3 className={BLOCK_TITLE}>Backup & export</h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <a
            href="/api/export?format=json"
            download
            onClick={recordLocalExport}
            className={`${BTN_SECONDARY} w-full`}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export JSON backup
          </a>
          <a
            href="/api/export?format=csv"
            download
            onClick={recordLocalExport}
            className={`${BTN_SECONDARY} w-full`}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export daily CSV
          </a>
          <a
            href="/api/export?format=md-zip"
            download
            onClick={recordLocalExport}
            className={`${BTN_SECONDARY} w-full`}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Journal Markdown (.zip)
          </a>
          <button
            type="button"
            onClick={() => {
              void (async () => {
                setDigestError(null);
                try {
                  await navigator.clipboard.writeText(formatLast7DaysMarkdown(data));
                  setDigestCopied(true);
                  window.setTimeout(() => setDigestCopied(false), 2000);
                } catch {
                  setDigestCopied(false);
                  setDigestError('Could not copy the 7-day digest.');
                }
              })();
            }}
            className={`${BTN_SECONDARY} w-full`}
          >
            {digestCopied ? 'Copied 7d digest' : 'Copy last 7 days (Markdown)'}
          </button>
        </div>
        {digestError ? <p className={CARD_DESC}>{digestError}</p> : null}
        <p className={MONO}>{backupCaption(lastExportAt)}</p>

        <div className="flex flex-col gap-3 pt-2">
          <button
            type="button"
            onClick={() => {
              setRestoreOpen((current) => !current);
              if (restoreOpen) resetRestore();
            }}
            aria-expanded={restoreOpen}
            aria-controls="json-restore-panel"
            className={`${BTN_SECONDARY} self-start`}
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            Restore from JSON backup
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 ${restoreOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          <div
            id="json-restore-panel"
            hidden={!restoreOpen}
            className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low/60 p-4"
          >
            <p className={CARD_DESC}>
              Choose a MalexOS JSON backup. Restore previews row counts first, then writes after you confirm.
            </p>
            <label htmlFor="json-restore-file" className={LABEL}>
              Backup file
            </label>
            <input
              id="json-restore-file"
              type="file"
              accept="application/json,.json"
              disabled={restoreBusy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                void handleRestoreFile(file);
              }}
              className={`block w-full font-body text-[13px] text-on-surface-muted file:mr-3 file:min-h-11 file:rounded-full file:border file:border-outline-subtle file:bg-surface file:px-4 file:font-body file:text-[13px] file:text-on-surface ${FOCUS}`}
            />

            {restoreBackup || restoreCounts.length > 0 || restoreTotalRows > 0 ? (
              <div className="flex flex-col gap-2">
                <p className={MONO}>
                  {restoreBackup ? 'Dry run' : 'Restored'} · {restoreTotalRows}{' '}
                  {plural(restoreTotalRows, 'row', 'rows')}
                </p>
                {restoreCounts.length > 0 ? (
                  <ul className="grid grid-cols-2 gap-x-4 gap-y-1">
                    {restoreCounts.map((row) => (
                      <li key={row.table} className={`${MONO} flex items-center justify-between gap-3`}>
                        <span>{row.table}</span>
                        <span>{row.count}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            {restoreWarnings.length > 0 ? (
              <ul className="flex flex-col gap-1">
                {restoreWarnings.map((warning) => (
                  <li key={warning} className="font-body text-[12px] leading-4 text-on-surface-muted">
                    {warning}
                  </li>
                ))}
              </ul>
            ) : null}

            {restoreBackup ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleConfirmRestore()}
                  disabled={restoreBusy}
                  className={BTN_PRIMARY}
                >
                  {restoreBusy ? 'Restoring…' : 'Confirm restore'}
                </button>
                <button
                  type="button"
                  onClick={resetRestore}
                  disabled={restoreBusy}
                  className={BTN_QUIET}
                >
                  Cancel
                </button>
              </div>
            ) : null}

            <FeedbackLine feedback={restoreFeedback} />
          </div>

          <button
            type="button"
            onClick={() => {
              const next = !deletedOpen;
              setDeletedOpen(next);
              deletedFetchControllerRef.current?.abort();
              deletedFetchControllerRef.current = null;
              if (!next) {
                setDeletedLoading(false);
                return;
              }
              const controller = new AbortController();
              deletedFetchControllerRef.current = controller;
              setDeletedLoading(true);
              setDeletedError(null);
              void fetch('/api/restore', { cache: 'no-store', signal: controller.signal })
                .then(async (res) => {
                  if (!res.ok) throw new Error(await readError(res, 'Could not load recently deleted items.'));
                  const json = (await res.json()) as {
                    items?: Array<{
                      entity: 'daily_entry' | 'vault_item' | 'workout_session';
                      id: string;
                      label: string;
                      deletedAt: string;
                    }>;
                  };
                  if (controller.signal.aborted) return;
                  setDeletedItems(json.items ?? []);
                })
                .catch((err: unknown) => {
                  if (controller.signal.aborted) return;
                  setDeletedError(errorText(err, 'Could not load recently deleted items.'));
                })
                .finally(() => {
                  if (!controller.signal.aborted) setDeletedLoading(false);
                });
            }}
            aria-expanded={deletedOpen}
            aria-controls="recently-deleted-panel"
            className={`${BTN_QUIET} self-start`}
          >
            Recently deleted (30d)
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 ${deletedOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          <div
            id="recently-deleted-panel"
            hidden={!deletedOpen}
            className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low/60 p-4"
          >
            <p className={CARD_DESC}>Restore journal days, vault items, and workouts deleted in the last 30 days.</p>
            {deletedLoading ? <p className={CARD_DESC}>Loading recently deleted…</p> : null}
            {deletedError ? (
              <p role="alert" className={`${ALERT_BOX} font-body text-[13px] leading-5 text-on-surface`}>
                {deletedError}
              </p>
            ) : null}
            {!deletedLoading && !deletedError && deletedItems.length === 0 ? (
              <p className={CARD_DESC}>Nothing deleted in the last 30 days.</p>
            ) : null}
            {deletedItems.length > 0 ? (
              <ul className="flex flex-col divide-y divide-outline-subtle rounded-xl border border-outline-subtle bg-surface">
                {deletedItems.map((item) => (
                  <li key={`${item.entity}:${item.id}`} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate font-body text-[14px] text-on-surface">{item.label}</span>
                      <span className={MONO}>
                        {item.entity === 'daily_entry'
                          ? 'Journal'
                          : item.entity === 'vault_item'
                            ? 'Saved Link'
                            : 'Workout'}{' '}
                        · {formatRelativeTime(item.deletedAt)}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={restoringId != null}
                      onClick={() => {
                        void (async () => {
                          setRestoringId(item.id);
                          setDeletedError(null);
                          try {
                            const res = await fetch('/api/restore', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ entity: item.entity, id: item.id }),
                            });
                            if (!res.ok) {
                              throw new Error(await readError(res, 'Could not restore this item.'));
                            }
                            setDeletedItems((current) => current.filter((row) => row.id !== item.id));
                            await refresh(true);
                          } catch (err) {
                            setDeletedError(errorText(err, 'Could not restore this item.'));
                          } finally {
                            setRestoringId(null);
                          }
                        })();
                      }}
                      className={BTN_SECONDARY}
                    >
                      {restoringId === item.id ? 'Restoring…' : 'Restore'}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      </footer>
    </section>
  );
}

function FocusTimerAlertsBlock() {
  const prefsRaw = useSyncExternalStore(
    subscribeFocusAlertPrefs,
    getFocusAlertPrefsSnapshot,
    getFocusAlertPrefsServerSnapshot,
  );
  const prefs = parseFocusAlertPrefs(prefsRaw);
  const [notifyNote, setNotifyNote] = useState<string | null>(null);

  function toggleSound() {
    writeFocusAlertPrefs({ ...prefs, sound: !prefs.sound });
  }

  async function toggleNotify() {
    setNotifyNote(null);
    if (prefs.notify) {
      writeFocusAlertPrefs({ ...prefs, notify: false });
      return;
    }
    if (!('Notification' in window)) {
      setNotifyNote('This browser does not support notifications.');
      return;
    }
    if (Notification.permission === 'denied') {
      setNotifyNote('Notifications are blocked in this browser. Allow them in site settings if you want a quiet focus alert.');
      return;
    }
    if (Notification.permission === 'default') {
      try {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          setNotifyNote('Notifications stayed off. You can allow them later in the browser site settings.');
          return;
        }
      } catch {
        setNotifyNote('Could not request notification permission in this browser.');
        return;
      }
    }
    writeFocusAlertPrefs({ ...prefs, notify: true });
  }

  const toggleClass = `inline-flex min-h-11 items-center justify-center rounded-full border px-4 font-body text-[13px] font-medium transition-colors duration-100 ${FOCUS}`;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low/60 p-4 sm:p-5">
      <h3 className={BLOCK_TITLE}>Focus Timer Alerts</h3>
      <p className={CARD_DESC}>Optional quiet cues when a planned focus block finishes. Both stay off until you turn them on.</p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={prefs.sound}
          onClick={toggleSound}
          className={`${toggleClass} ${
            prefs.sound
              ? 'border-outline bg-surface text-on-surface'
              : 'border-outline-subtle bg-surface text-on-surface-variant hover:border-outline hover:text-on-surface'
          }`}
        >
          Quiet completion chime
        </button>
        <button
          type="button"
          onClick={() => playQuietFocusChime()}
          className={`inline-flex min-h-11 items-center justify-center rounded-full px-3 font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
        >
          Test
        </button>
      </div>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          aria-pressed={prefs.notify}
          onClick={() => void toggleNotify()}
          className={`${toggleClass} self-start ${
            prefs.notify
              ? 'border-outline bg-surface text-on-surface'
              : 'border-outline-subtle bg-surface text-on-surface-variant hover:border-outline hover:text-on-surface'
          }`}
        >
          Browser notification
        </button>
        {notifyNote ? <p className={CARD_DESC}>{notifyNote}</p> : null}
      </div>
    </div>
  );
}

function VaultWebClipperBlock() {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  async function copyBookmarklet() {
    setCopyError(null);
    const bookmarklet = clipperBookmarklet(window.location.origin);
    try {
      await navigator.clipboard.writeText(bookmarklet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyError('Could not copy the bookmarklet. Copy it from the browser address bar after opening /capture.');
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-outline-subtle bg-surface-container-low/60 p-4 sm:p-5">
      <h3 className={BLOCK_TITLE}>Saved Links Web Clipper</h3>
      <p className={CARD_DESC}>
        Save any page you are reading straight into Journal → Saved Links. Copy the bookmarklet, then click it from any site.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void copyBookmarklet()} className={`${BTN_SECONDARY} min-h-11`}>
          {copied ? 'Copied' : 'Copy bookmarklet'}
        </button>
        <Link
          href="/capture"
          className={`inline-flex min-h-11 items-center font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
        >
          Test /capture →
        </Link>
      </div>
      {copyError ? <p className={CARD_DESC}>{copyError}</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Account                                                             */
/* ------------------------------------------------------------------ */

function AccountCard({ email }: { email: string }) {
  const { signOut } = useOSActions();
  const [signingOut, setSigningOut] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function handleSignOut() {
    setSigningOut(true);
    setFailure(null);
    try {
      await signOut();
    } catch (err) {
      setFailure(errorText(err, 'Unable to sign out.'));
      setSigningOut(false);
    }
  }

  return (
    <section id="account" aria-labelledby="account-title" className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="account-title" className={CARD_TITLE}>
            Account
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <span className="break-all font-mono text-[12px] leading-4 text-on-surface-muted">
              {email || 'Signed in'}
            </span>
            <span className="text-on-surface-muted" aria-hidden="true">
              ·
            </span>
            <Link
              href="/privacy"
              className={`rounded font-body text-[13px] leading-5 text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
            >
              Privacy policy
            </Link>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={signingOut}
          className={`${BTN_BASE} ml-auto border border-outline bg-surface-container-low hover:bg-surface-container text-on-surface`}
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
      {failure ? (
        <p role="alert" className="font-body text-[13px] text-on-surface">
          {failure}
        </p>
      ) : null}
    </section>
  );
}
