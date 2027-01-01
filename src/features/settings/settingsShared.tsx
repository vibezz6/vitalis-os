'use client';

import { type ReactNode } from 'react';
import { Trash } from 'lucide-react';

import { readFocusAlertPrefs, type FocusAlertPrefs } from '@/lib/focus-alerts';
import type { OSPayload } from '@/types/os';

export const SECTIONS = [
  { id: 'simplicity', label: 'Simple Mode' },
  { id: 'guides', label: 'Guides' },
  { id: 'whoop-sync', label: 'WHOOP Sync' },
  { id: 'v2-ecosystem', label: 'Sleep, Lock-In & Bridges' },
  { id: 'profile-goals', label: 'Hydration & Profile' },
  { id: 'life-os', label: 'Life OS' },
  { id: 'commitments', label: 'Commitments' },
  { id: 'exercises-data', label: 'Exercises & Data' },
  { id: 'malexos-desktop', label: 'MalexOS Desktop' },
  { id: 'account', label: 'Account' },
] as const;

export type SectionId = (typeof SECTIONS)[number]['id'];

export const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
export const CARD = 'flex scroll-mt-32 flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface/85 p-5 sm:p-6';
export const SECTION_CARD =
  'flex scroll-mt-32 flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] sm:p-6';
export const CARD_TITLE = 'font-headline text-[20px] leading-6 text-on-surface';
export const CARD_DESC = 'font-body text-[13px] leading-5 text-on-surface-muted';
export const BLOCK_TITLE = 'font-body text-[14px] leading-5 font-medium text-on-surface';
export const LABEL = 'font-body text-[12px] leading-4 font-medium text-on-surface-muted';
export const MONO = 'font-mono text-[12px] leading-4 text-on-surface-muted tabular-nums';
export const INPUT_BASE = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 text-[16px] leading-5 text-on-surface transition-colors duration-100 placeholder:text-on-surface-muted/60 focus:border-outline disabled:opacity-60 sm:text-[14px] ${FOCUS}`;
export const INPUT = `${INPUT_BASE} font-body`;
export const INPUT_NUM = `${INPUT_BASE} font-mono tabular-nums`;
export const BTN_BASE = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 py-2 font-body text-[13px] leading-5 font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
export const BTN_PRIMARY = `${BTN_BASE} bg-primary text-on-primary hover:opacity-90`;
export const BTN_SECONDARY = `${BTN_BASE} border border-outline-subtle bg-surface-container-low text-on-surface hover:border-outline hover:bg-surface-container-high`;
export const BTN_QUIET = `${BTN_BASE} text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface`;
export const CARD_FOOTER = 'flex flex-wrap items-center justify-between gap-3 border-t border-outline-subtle pt-4';
export const ALERT_BOX = 'rounded-xl border border-outline-subtle bg-surface-container-low px-4 py-3';

export interface Feedback {
  ok: boolean;
  text: string;
}

export function FeedbackLine({ feedback }: { feedback: Feedback | null }) {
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

export async function readError(res: Response, fallback: string): Promise<string> {
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  return json.error || fallback;
}

export function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

export function isSectionId(value: string): value is SectionId {
  return SECTIONS.some((section) => section.id === value);
}

export function formatRelativeTime(iso: string | null | undefined): string {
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

export const LAST_EXPORT_KEY = 'malexos:last-export-at';
export const DEFAULT_FOCUS_ALERT_PREFS: FocusAlertPrefs = { sound: false, notify: false };

export function getFocusAlertPrefsSnapshot(): string {
  return JSON.stringify(readFocusAlertPrefs());
}

export function getFocusAlertPrefsServerSnapshot(): string {
  return JSON.stringify(DEFAULT_FOCUS_ALERT_PREFS);
}

export function parseFocusAlertPrefs(raw: string): FocusAlertPrefs {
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

export function backupCaption(iso: string | null): string {
  if (!iso) return 'No local backup yet';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'No local backup yet';
  if (Date.now() - ms > 30 * 86_400_000) return 'Backup older than 30 days';
  return `Last backup · ${formatRelativeTime(iso)}`;
}

export function clipperBookmarklet(origin: string): string {
  return `javascript:void(window.open('${origin}/capture?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title),'_blank'))`;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readCountRows(value: unknown): Array<{ table: string; count: number }> {
  if (!isRecord(value)) return [];
  return Object.entries(value)
    .flatMap(([table, count]) =>
      typeof count === 'number' && Number.isFinite(count) && count > 0 ? [{ table, count }] : [],
    )
    .sort((a, b) => a.table.localeCompare(b.table));
}

export function readTotalRows(value: unknown, rows: Array<{ table: string; count: number }>): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return rows.reduce((sum, row) => sum + row.count, 0);
}

export function readWarnings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
}

export function whoopUsesFallbackEncryptionKey(whoop: OSPayload['whoop']): boolean {
  return (whoop as { usingFallbackEncryptionKey?: boolean }).usingFallbackEncryptionKey === true;
}

export async function refreshOS(refresh: () => Promise<void>): Promise<void> {
  await (refresh as (force?: boolean) => Promise<void>)(true);
}

export const LAST_EXPORT_EVENT = 'malexos:last-export-at';

export function subscribeLastExport(cb: () => void): () => void {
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

export function getLastExportSnapshot(): string {
  try {
    return window.localStorage.getItem(LAST_EXPORT_KEY) ?? '';
  } catch {
    return '';
  }
}

export function getLastExportServerSnapshot(): string {
  return '';
}

export function Field({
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

export function MetricTile({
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

export function DeleteButton({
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
