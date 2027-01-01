import { extractInlineTags, formatDateRelative, formatDateShort } from '@/lib/format';
import { toNum } from '@/lib/math';
import type { DailyEntry, DaySummary, QuickNoteItem } from '@/types/os';

export interface DayDraft {
  markdown: string;
  day_rating: number | null;
  mood: string | null;
  energy_level: number | null;
  focus_level: number | null;
  tags: string[];
  pinned: boolean;
}

export interface DraftBackup extends DayDraft {
  baseRevision: number;
}

export const JOURNAL_MOODS = ['Locked In', 'Calm', 'Steady', 'Energized', 'Tired'] as const;
export const JOURNAL_RATINGS = [1, 2, 3, 4, 5] as const;

export const STARTER_PROMPTS: ReadonlyArray<{ label: string; hint: string; markdown: string }> = [
  {
    label: 'Morning Intent',
    hint: 'One priority + how you want to move today',
    markdown: '## Morning Intent\n\n- Main priority: \n- How I want to show up: \n',
  },
  {
    label: 'Brain Dump',
    hint: 'Clear your head fast with bullets',
    markdown: '- ',
  },
  {
    label: 'Evening Close',
    hint: 'One win, one lesson, one thing for tomorrow',
    markdown: '## Evening Close\n\n- Win today: \n- One thing to adjust: \n- Tomorrow starts with: \n',
  },
];

export function isValidDay(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01') return false;
  const dt = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === value;
}

export function shiftDay(dayDate: string, delta: number): string {
  return new Date(Date.parse(`${dayDate}T12:00:00Z`) + delta * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#/, '').toLowerCase().slice(0, 32);
}

export function cleanTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = normalizeTag(raw);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
    if (result.length === 15) break;
  }
  return result;
}

export function collectDistinctEntryTags(entries: DailyEntry[]): string[] {
  const seen = new Set<string>();
  for (const entry of entries) {
    for (const raw of entry.tags ?? []) {
      const tag = normalizeTag(raw);
      if (tag) seen.add(tag);
    }
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b));
}

export function entryRevision(entry: DailyEntry | null | undefined): number {
  if (!entry || entry.id.startsWith('pending-')) return 0;
  return entry.revision ?? 0;
}

export function draftFromEntry(entry: DailyEntry | null): DayDraft {
  return {
    markdown: entry?.journal_markdown ?? '',
    day_rating: entry?.day_rating ?? null,
    mood: entry?.mood ?? null,
    energy_level: entry?.energy_level ?? null,
    focus_level: entry?.focus_level ?? null,
    tags: entry?.tags ?? [],
    pinned: Boolean(entry?.pinned),
  };
}

export function draftsEqual(a: DayDraft, b: DayDraft): boolean {
  return (
    a.markdown === b.markdown &&
    a.day_rating === b.day_rating &&
    a.mood === b.mood &&
    a.energy_level === b.energy_level &&
    a.focus_level === b.focus_level &&
    a.tags.length === b.tags.length &&
    a.tags.every((tag, i) => tag === b.tags[i]) &&
    a.pinned === b.pinned
  );
}

export function deepFieldsMatchSaved(
  serverEntry: DailyEntry,
  saved: DayDraft,
  savedPinned: boolean,
): boolean {
  return (
    draftsEqual(draftFromEntry(serverEntry), saved) && Boolean(serverEntry.pinned) === savedPinned
  );
}

export function entryPayload(
  dayDate: string,
  draft: DayDraft,
  expectedRevision?: number,
): Record<string, unknown> {
  return {
    action: 'update_day',
    day_date: dayDate,
    journal_markdown: draft.markdown,
    day_rating: draft.day_rating,
    mood: draft.mood ? draft.mood.trim().slice(0, 32) || null : null,
    energy_level: draft.energy_level,
    focus_level: draft.focus_level,
    tags: cleanTags(draft.tags),
    pinned: draft.pinned,
    ...(expectedRevision !== undefined ? { expected_revision: expectedRevision } : {}),
  };
}

export function backupKey(userId: string, selectedDate: string): string {
  return `malexos:journal-draft:v2:${userId}:${selectedDate}`;
}

function ratingOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5
    ? value
    : null;
}

export function readBackup(key: string): DraftBackup | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DraftBackup> | null;
    if (!parsed || typeof parsed.markdown !== 'string') return null;
    return {
      markdown: parsed.markdown.slice(0, 40000),
      day_rating: ratingOrNull(parsed.day_rating),
      mood: typeof parsed.mood === 'string' && parsed.mood ? parsed.mood.slice(0, 32) : null,
      energy_level: ratingOrNull(parsed.energy_level),
      focus_level: ratingOrNull(parsed.focus_level),
      tags: Array.isArray(parsed.tags)
        ? cleanTags(parsed.tags.filter((tag): tag is string => typeof tag === 'string'))
        : [],
      pinned: parsed.pinned === true,
      baseRevision: typeof parsed.baseRevision === 'number' ? parsed.baseRevision : 0,
    };
  } catch {
    return null;
  }
}

export function writeBackup(key: string, draft: DayDraft, baseRevision: number): void {
  if (typeof window === 'undefined') return;
  const backup: DraftBackup = {
    markdown: draft.markdown,
    day_rating: draft.day_rating,
    mood: draft.mood,
    energy_level: draft.energy_level,
    focus_level: draft.focus_level,
    tags: draft.tags,
    pinned: draft.pinned,
    baseRevision,
  };
  try {
    window.localStorage.setItem(key, JSON.stringify(backup));
  } catch {
    // Ignore storage errors
  }
}

export function clearBackup(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export function stripBackup(backup: DraftBackup): DayDraft {
  const { baseRevision: _baseRevision, ...draft } = backup;
  void _baseRevision;
  return draft;
}

const confirmedEntries = new Map<string, DailyEntry>();
const dayListeners = new Map<string, Set<(entry: DailyEntry) => void>>();

export function getConfirmedEntry(key: string): DailyEntry | undefined {
  return confirmedEntries.get(key);
}

export function publishEntry(key: string, entry: DailyEntry): void {
  const known = confirmedEntries.get(key);
  if (known && entryRevision(known) > entryRevision(entry)) return;
  confirmedEntries.set(key, entry);
  dayListeners.get(key)?.forEach((listener) => listener(entry));
}

export function subscribeEntry(key: string, listener: (entry: DailyEntry) => void): () => void {
  const bucket = dayListeners.get(key) ?? new Set();
  bucket.add(listener);
  dayListeners.set(key, bucket);
  return () => {
    const current = dayListeners.get(key);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) dayListeners.delete(key);
  };
}

export function newestEntry(...entries: Array<DailyEntry | null | undefined>): DailyEntry | null {
  let best: DailyEntry | null = null;
  for (const entry of entries) {
    if (!entry) continue;
    if (!best || entryRevision(entry) > entryRevision(best)) best = entry;
  }
  return best;
}

export function mergeEntry(live: DailyEntry | null, confirmed: DailyEntry | null): DailyEntry | null {
  const best = newestEntry(live, confirmed);
  if (!best || !live || best === live) return best;
  const pending = live.quick_notes.filter(
    (b) => b.pending && !best.quick_notes.some((other) => other.id === b.id),
  );
  return pending.length > 0 ? { ...best, quick_notes: [...best.quick_notes, ...pending] } : best;
}

export function overlayHydratedMarkdown(
  live: DailyEntry | null,
  hydrated: DailyEntry | null | undefined,
): DailyEntry | null {
  if (!hydrated) return live;
  if (!live) return hydrated;
  if ((live.journal_markdown ?? '').trim() !== '') return live;
  return {
    ...live,
    journal_markdown: hydrated.journal_markdown,
    quick_notes: live.quick_notes.length > 0 ? live.quick_notes : hydrated.quick_notes,
  };
}

export async function journalRequest<T>(
  method: 'POST' | 'PATCH',
  body: Record<string, unknown>,
  keepalive = false,
): Promise<T> {
  const payload = JSON.stringify(body);
  const res = await fetch('/api/journal', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: keepalive && payload.length < 30_000,
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || 'Unable to update this journal entry.');
  return json;
}

export function undoPromotion(current: string, previous: string, promoted: string): string {
  if (current === promoted) return previous;
  const base = previous.trimEnd();
  const inserted = base ? promoted.slice(base.length) : promoted;
  const index = inserted ? current.lastIndexOf(inserted) : -1;
  if (index >= 0) return current.slice(0, index) + current.slice(index + inserted.length);
  return previous;
}

export function stripMarkdownPreview(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+•]|\d+\.)\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function dayPreview(entry: DailyEntry | null): string {
  const md = stripMarkdownPreview(entry?.journal_markdown ?? '');
  if (md) return md;
  const bullet = entry?.quick_notes[0]?.text.trim();
  if (bullet) return bullet;
  return '';
}

export function collectDayTags(day: DaySummary): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const add = (raw: string) => {
    const tag = raw.trim().replace(/^#+/, '').trim().toLowerCase();
    if (!tag || seen.has(tag)) return;
    seen.add(tag);
    result.push(tag);
  };
  for (const tag of day.entry?.tags ?? []) add(tag);
  for (const bullet of day.entry?.quick_notes ?? []) {
    for (const tag of extractInlineTags(bullet.text)) add(tag);
  }
  return result;
}

export function matchesJournalQuery(day: DaySummary, query: string, todayDate: string): boolean {
  const entry = day.entry;
  const haystack = [
    day.dayDate,
    formatDateShort(day.dayDate),
    formatDateRelative(day.dayDate, todayDate),
    entry?.journal_markdown ?? '',
    entry?.mood ?? '',
    ...(entry?.quick_notes.map((b: QuickNoteItem) => b.text) ?? []),
    ...(entry?.tags ?? []),
    ...collectDayTags(day),
    ...day.studySessions.flatMap((s) => [s.subject, s.topic ?? '', s.notes ?? '']),
  ];
  return haystack.some((value) => value.toLowerCase().includes(query));
}

export function hasSubstantiveJournalDay(day: DaySummary): boolean {
  const entry = day.entry;
  return Boolean(
    (entry?.journal_markdown ?? '').trim() !== '' ||
      (entry?.quick_notes?.length ?? 0) > 0 ||
      entry?.mood ||
      entry?.day_rating != null ||
      day.focusMinutes > 0 ||
      day.workoutSessions.length > 0 ||
      day.whoopWorkouts.length > 0 ||
      toNum(day.whoop?.recovery_score) != null,
  );
}
