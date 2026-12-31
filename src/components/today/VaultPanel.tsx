'use client';

import { useMemo, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react';
import { useOS } from '@/components/OSProvider';
import { formatDateShort } from '@/lib/format';
import type { Goal, VaultItem, VaultKind, VaultStatus } from '@/types/os';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT_CLASS = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const PRIMARY_PILL_CLASS = `inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const QUIET_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full px-2.5 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;
const CHIP_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border px-3.5 font-body text-[13px] transition-colors duration-100 ${FOCUS_CLASS}`;

const STATUS_FILTERS: ReadonlyArray<{ value: VaultStatus; label: string }> = [
  { value: 'queued', label: 'Queued' },
  { value: 'active', label: 'Active' },
  { value: 'done', label: 'Done' },
];

const KIND_FILTERS: ReadonlyArray<{ value: VaultKind | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'article', label: 'Article' },
  { value: 'video', label: 'Video' },
  { value: 'book', label: 'Book' },
  { value: 'tool', label: 'Tool' },
  { value: 'reference', label: 'Reference' },
];

const KIND_LABEL: Record<VaultKind, string> = {
  article: 'Article',
  video: 'Video',
  book: 'Book',
  tool: 'Tool',
  reference: 'Reference',
};

const KIND_VALUES: VaultKind[] = ['article', 'video', 'book', 'tool', 'reference'];

function chipTone(selected: boolean): string {
  return selected
    ? 'border-outline bg-surface-container-high text-on-surface'
    : 'border-outline-subtle bg-surface-container-low text-on-surface-variant hover:border-outline hover:text-on-surface';
}

function isHttpUrl(value: string | null | undefined): value is string {
  return Boolean(value && (value.startsWith('http://') || value.startsWith('https://')));
}

function hostnameFromUrl(url: string): string | null {
  if (!isHttpUrl(url)) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function looksLikeUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (isHttpUrl(trimmed)) return true;
  return /^[a-z0-9.-]+\.[a-z]{2,}([/:?#].*)?$/i.test(trimmed);
}

function normalizeUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (isHttpUrl(trimmed)) return trimmed;
  if (looksLikeUrl(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

function asVaultKind(value: string): VaultKind {
  return KIND_VALUES.includes(value as VaultKind) ? (value as VaultKind) : 'article';
}

function initialStatusFilter(items: VaultItem[]): VaultStatus {
  return items.some((item) => item.status === 'active') ? 'active' : 'queued';
}

export function VaultPanel() {
  const {
    data,
    activeFocus,
    appendQuickBullet,
    createVaultItem,
    updateVaultItem,
    setVaultItemStatus,
    deleteVaultItem,
    startFocus,
    advanceVaultReview,
  } = useOS();

  const items = useMemo(() => data?.vaultItems ?? [], [data?.vaultItems]);
  const [statusOverride, setStatusOverride] = useState<VaultStatus | null>(null);
  const [bootStatus, setBootStatus] = useState<VaultStatus | null>(null);
  const [kindFilter, setKindFilter] = useState<VaultKind | 'all'>('all');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [kind, setKind] = useState<VaultKind>('article');
  const [goalId, setGoalId] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [focusNoticeId, setFocusNoticeId] = useState<string | null>(null);
  const [takeawayId, setTakeawayId] = useState<string | null>(null);
  const [takeawayDraft, setTakeawayDraft] = useState('');
  const [logTakeawayToJournal, setLogTakeawayToJournal] = useState(true);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [notesDrafts, setNotesDrafts] = useState<Record<string, string>>({});

  if (data && bootStatus == null) {
    setBootStatus(initialStatusFilter(items));
  }

  const statusFilter = statusOverride ?? bootStatus ?? 'queued';

  const activeGoals = useMemo(
    () => (data?.goals ?? []).filter((goal) => goal.status === 'active'),
    [data?.goals],
  );
  const goalsById = useMemo(() => {
    const map = new Map<string, Goal>();
    for (const goal of data?.goals ?? []) map.set(goal.id, goal);
    return map;
  }, [data?.goals]);

  const counts = useMemo(() => {
    const next = { queued: 0, active: 0, done: 0 };
    for (const item of items) {
      if (item.status === 'queued' || item.status === 'active' || item.status === 'done') {
        next[item.status] += 1;
      }
    }
    return next;
  }, [items]);

  const visibleItems = useMemo(() => {
    return items.filter((item) => {
      if (item.status !== statusFilter) return false;
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      return true;
    });
  }, [items, kindFilter, statusFilter]);

  if (!data) return null;

  const todayDate = data.todayDate;

  function applyUrl(nextUrl: string, currentTitle: string) {
    setUrl(nextUrl);
    if (!currentTitle.trim()) {
      const host = hostnameFromUrl(normalizeUrl(nextUrl) ?? '');
      if (host) setTitle(host);
    }
  }

  function onTitlePaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData('text');
    if (title.trim() || !looksLikeUrl(pasted)) return;
    event.preventDefault();
    const normalized = normalizeUrl(pasted) ?? pasted.trim();
    setUrl(normalized);
    const host = hostnameFromUrl(normalized);
    setTitle(host ?? pasted.trim());
  }

  async function handleCreate(event?: FormEvent) {
    event?.preventDefault();
    const trimmedTitle = title.trim();
    const normalizedUrl = url.trim() ? normalizeUrl(url) : null;
    if (!trimmedTitle) {
      setError('Enter a title.');
      return;
    }
    if (normalizedUrl && !isHttpUrl(normalizedUrl)) {
      setError('URL must start with http:// or https://.');
      return;
    }
    setError(null);
    setTitle('');
    setUrl('');
    setNotes('');
    setGoalId('');
    setKind('article');
    if (statusFilter === 'done') setStatusOverride('queued');
    void createVaultItem({
      title: trimmedTitle,
      url: normalizedUrl,
      kind,
      notes: notes.trim() || null,
      goal_id: goalId || null,
    }).then((result) => {
      if (!result.ok) setError(result.error || 'Could not save vault item.');
    });
  }

  function isImeComposing(event: KeyboardEvent<HTMLInputElement>): boolean {
    return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
  }

  function onCaptureEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && !isImeComposing(event)) {
      event.preventDefault();
      void handleCreate();
    }
  }

  async function handleStartReading(item: VaultItem) {
    setError(null);
    setFocusNoticeId(null);
    const statusResult = await setVaultItemStatus(item.id, 'active', todayDate);
    if (!statusResult.ok) {
      setError(statusResult.error || 'Could not start this item.');
      return;
    }
    if (activeFocus) {
      setFocusNoticeId(item.id);
      return;
    }
    startFocus({
      subject: item.title.slice(0, 80),
      mode: 'countdown',
      plannedMin: 25,
      kind: 'reading',
      goalId: item.goal_id ?? null,
    });
  }

  async function handleStatus(item: VaultItem, status: VaultStatus) {
    setError(null);
    const result = await setVaultItemStatus(item.id, status, todayDate);
    if (!result.ok) setError(result.error || 'Could not update vault item.');
  }

  async function saveTitle(item: VaultItem) {
    const next = editTitle.trim();
    if (!next || next === item.title) {
      setEditingId(null);
      return;
    }
    setError(null);
    const result = await updateVaultItem(item.id, { title: next });
    if (!result.ok) {
      setError(result.error || 'Could not rename vault item.');
      return;
    }
    setEditingId(null);
  }

  function onEditKey(event: KeyboardEvent<HTMLInputElement>, item: VaultItem) {
    if (event.key === 'Enter' && !isImeComposing(event)) {
      event.preventDefault();
      void saveTitle(item);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setEditingId(null);
    }
  }

  function openTakeaway(item: VaultItem) {
    setTakeawayId((current) => (current === item.id ? null : item.id));
    setTakeawayDraft(item.takeaway ?? '');
    setLogTakeawayToJournal(Boolean(item.takeaway));
    setMenuId(null);
  }

  async function markDone(item: VaultItem, takeaway: string, logToJournal: boolean) {
    setError(null);
    const result = await setVaultItemStatus(item.id, 'done', todayDate);
    if (!result.ok) {
      setError(result.error || 'Could not update vault item.');
      return;
    }
    const note = takeaway.trim();
    if (note && logToJournal) {
      const bullet = await appendQuickBullet(todayDate, `Finished "${item.title}": ${note}`);
      if (!bullet.ok) setError(bullet.error || 'Marked done, but could not log the takeaway.');
    }
    const review = await advanceVaultReview(item.id, 'schedule', todayDate, note || null);
    if (!review.ok) {
      setError(review.error || 'Marked done, but could not schedule spaced review.');
    }
    setTakeawayId(null);
    setTakeawayDraft('');
    setLogTakeawayToJournal(true);
  }

  function onTakeawayEnter(event: KeyboardEvent<HTMLInputElement>, item: VaultItem) {
    if (event.key === 'Enter' && !isImeComposing(event)) {
      event.preventDefault();
      void markDone(item, takeawayDraft, logTakeawayToJournal);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setTakeawayId(null);
      setTakeawayDraft('');
    }
  }

  async function handleGoal(item: VaultItem, nextGoalId: string) {
    setError(null);
    const result = await updateVaultItem(item.id, { goal_id: nextGoalId || null });
    if (!result.ok) setError(result.error || 'Could not link horizon.');
  }

  async function saveNotes(item: VaultItem) {
    const next = (notesDrafts[item.id] ?? item.notes ?? '').trim();
    if ((item.notes ?? '') === next) return;
    setError(null);
    const result = await updateVaultItem(item.id, { notes: next || null });
    if (!result.ok) setError(result.error || 'Could not save notes.');
  }

  async function scheduleReview(item: VaultItem) {
    setError(null);
    const result = await advanceVaultReview(item.id, 'schedule', todayDate, item.takeaway);
    if (!result.ok) setError(result.error || 'Could not schedule spaced review.');
    else setMenuId(null);
  }

  async function handleRemove(item: VaultItem) {
    if (removeId !== item.id) {
      setRemoveId(item.id);
      return;
    }
    setError(null);
    const result = await deleteVaultItem(item.id);
    setRemoveId(null);
    setMenuId(null);
    if (!result.ok) setError(result.error || 'Could not remove vault item.');
  }

  return (
    <section className="rounded-2xl border border-outline-subtle bg-surface/85 p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h2 className="font-headline text-[20px] leading-6 text-on-surface">Vault</h2>
          <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">
            {counts.queued + counts.active} open
          </span>
        </div>
        <p className="font-body text-[13px] text-on-surface-muted">Reading & links</p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Vault status">
        {STATUS_FILTERS.map((item) => (
          <button
            key={item.value}
            type="button"
            aria-pressed={statusFilter === item.value}
            className={`${CHIP_CLASS} ${chipTone(statusFilter === item.value)}`}
            onClick={() => setStatusOverride(item.value)}
          >
            {item.label}
            <span className="ml-1.5 font-mono text-[12px] tabular-nums text-on-surface-muted">
              {counts[item.value]}
            </span>
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Vault kind">
        {KIND_FILTERS.map((item) => (
          <button
            key={item.value}
            type="button"
            aria-pressed={kindFilter === item.value}
            className={`${CHIP_CLASS} ${chipTone(kindFilter === item.value)}`}
            onClick={() => setKindFilter(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <form className="mt-4 flex flex-col gap-2" onSubmit={(event) => void handleCreate(event)}>
        <p className="font-body text-[13px] font-medium text-on-surface">+ Add to vault</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onPaste={onTitlePaste}
            onKeyDown={onCaptureEnter}
            placeholder="Title"
            aria-label="Vault title"
            maxLength={200}
            className={INPUT_CLASS}
          />
          <input
            value={url}
            onChange={(event) => applyUrl(event.target.value, title)}
            onKeyDown={onCaptureEnter}
            placeholder="https://…"
            aria-label="Vault URL"
            inputMode="url"
            maxLength={2000}
            className={INPUT_CLASS}
          />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,160px)_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <select
            value={kind}
            onChange={(event) => setKind(asVaultKind(event.target.value))}
            aria-label="Vault kind"
            className={INPUT_CLASS}
          >
            {KIND_VALUES.map((value) => (
              <option key={value} value={value}>
                {KIND_LABEL[value]}
              </option>
            ))}
          </select>
          {activeGoals.length > 0 ? (
            <select
              value={goalId}
              onChange={(event) => setGoalId(event.target.value)}
              aria-label="Link horizon"
              className={INPUT_CLASS}
            >
              <option value="">No horizon</option>
              {activeGoals.map((goal) => (
                <option key={goal.id} value={goal.id}>
                  {goal.title}
                </option>
              ))}
            </select>
          ) : (
            <span className="hidden sm:block" />
          )}
          <input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            onKeyDown={onCaptureEnter}
            placeholder="Optional note"
            aria-label="Vault note"
            maxLength={280}
            className={INPUT_CLASS}
          />
          <button type="submit" className={PRIMARY_PILL_CLASS} disabled={!title.trim()}>
            Add
          </button>
        </div>
      </form>

      {error ? (
        <p role="alert" className="mt-3 font-body text-[13px] text-on-surface-variant">
          {error}
        </p>
      ) : null}

      {visibleItems.length === 0 ? (
        <p className="mt-5 font-body text-[14px] text-on-surface-variant">
          Save articles, papers, repos, or books here — or press ⌘K → Link from anywhere.
        </p>
      ) : (
        <ul className="mt-4 flex flex-col gap-2">
          {visibleItems.map((item) => {
            const host = item.url ? hostnameFromUrl(item.url) : null;
            const itemKind = asVaultKind(item.kind);
            const menuOpen = menuId === item.id;
            const notesValue = notesDrafts[item.id] ?? item.notes ?? '';
            return (
              <li
                key={item.id}
                className="rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-2"
              >
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    {editingId === item.id ? (
                      <input
                        value={editTitle}
                        onChange={(event) => setEditTitle(event.target.value)}
                        onKeyDown={(event) => onEditKey(event, item)}
                        aria-label={`Rename ${item.title}`}
                        maxLength={200}
                        autoFocus
                        className={INPUT_CLASS}
                      />
                    ) : (
                      <button
                        type="button"
                        className={`block max-w-full truncate text-left font-body text-[15px] text-on-surface ${FOCUS_CLASS}`}
                        onClick={() => {
                          setEditingId(item.id);
                          setEditTitle(item.title);
                        }}
                      >
                        {item.title}
                      </button>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {host && item.url ? (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`inline-flex min-h-11 items-center gap-1 font-body text-[12px] text-on-surface-variant hover:text-on-surface ${FOCUS_CLASS}`}
                        >
                          <svg
                            viewBox="0 0 16 16"
                            className="h-3.5 w-3.5"
                            fill="none"
                            aria-hidden="true"
                          >
                            <path
                              d="M6.5 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7A1.5 1.5 0 0 0 12.5 12V9.5M9 2.5h4.5V7M13.2 2.8 7.5 8.5"
                              stroke="currentColor"
                              strokeWidth="1.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                          {host}
                        </a>
                      ) : null}
                      <span className="rounded-full border border-outline-subtle px-2 py-0.5 font-body text-[11px] text-on-surface-muted">
                        {KIND_LABEL[itemKind]}
                      </span>
                    </div>
                    {item.status === 'done' && item.takeaway ? (
                      <p className="mt-1 font-body text-[13px] text-on-surface-variant">
                        {item.takeaway}
                      </p>
                    ) : null}
                    {item.status === 'done' && item.next_review_date ? (
                      <p className="mt-0.5 font-body text-[12px] text-on-surface-muted">
                        Review {formatDateShort(item.next_review_date)}
                      </p>
                    ) : null}
                    {focusNoticeId === item.id ? (
                      <p className="mt-1 font-body text-[12px] text-on-surface-muted">
                        A focus session is already running.
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {item.status !== 'done' ? (
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => void handleStartReading(item)}
                      >
                        Start reading
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => void handleStatus(item, 'queued')}
                      >
                        Requeue
                      </button>
                    )}
                    {item.status !== 'done' ? (
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        aria-expanded={takeawayId === item.id}
                        onClick={() => openTakeaway(item)}
                      >
                        Done
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-expanded={menuOpen}
                      aria-label={`More actions for ${item.title}`}
                      className={`${QUIET_PILL_CLASS} min-w-11`}
                      onClick={() => {
                        setMenuId(menuOpen ? null : item.id);
                        setRemoveId(null);
                        setNotesDrafts((prev) => ({
                          ...prev,
                          [item.id]: prev[item.id] ?? item.notes ?? '',
                        }));
                      }}
                    >
                      ⋯
                    </button>
                  </div>
                </div>

                {menuOpen ? (
                  <div className="mt-2 flex flex-col gap-2 border-t border-outline-subtle pt-2">
                    {item.status !== 'done' ? (
                      <button
                        type="button"
                        className={`${QUIET_PILL_CLASS} self-start`}
                        onClick={() => openTakeaway(item)}
                      >
                        Mark done
                      </button>
                    ) : null}
                    {activeGoals.length > 0 || item.goal_id ? (
                      <select
                        value={item.goal_id ?? ''}
                        onChange={(event) => void handleGoal(item, event.target.value)}
                        aria-label={`Horizon for ${item.title}`}
                        className={`${INPUT_CLASS} max-w-[220px]`}
                      >
                        <option value="">No horizon</option>
                        {activeGoals.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.title}
                          </option>
                        ))}
                        {item.goal_id && !activeGoals.some((entry) => entry.id === item.goal_id) ? (
                          <option value={item.goal_id}>
                            {goalsById.get(item.goal_id)?.title ?? 'Linked horizon'}
                          </option>
                        ) : null}
                      </select>
                    ) : null}
                    <label className="font-body text-[12px] text-on-surface-muted" htmlFor={`vault-notes-${item.id}`}>
                      Notes
                    </label>
                    <input
                      id={`vault-notes-${item.id}`}
                      value={notesValue}
                      onChange={(event) =>
                        setNotesDrafts((prev) => ({ ...prev, [item.id]: event.target.value }))
                      }
                      onBlur={() => void saveNotes(item)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !isImeComposing(event)) {
                          event.preventDefault();
                          void saveNotes(item);
                        }
                      }}
                      placeholder="Optional note"
                      maxLength={4000}
                      className={INPUT_CLASS}
                    />
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => void scheduleReview(item)}
                      >
                        Schedule spaced review
                      </button>
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => void handleRemove(item)}
                      >
                        {removeId === item.id ? 'Confirm remove' : 'Remove'}
                      </button>
                    </div>
                  </div>
                ) : null}

                {takeawayId === item.id && item.status !== 'done' ? (
                  <div className="mt-2 flex flex-col gap-2 rounded-lg border border-outline-subtle bg-surface px-2.5 py-2">
                    <label
                      htmlFor={`vault-takeaway-${item.id}`}
                      className="font-body text-[12px] text-on-surface-muted"
                    >
                      Optional 1-line takeaway
                    </label>
                    <input
                      id={`vault-takeaway-${item.id}`}
                      value={takeawayDraft}
                      onChange={(event) => {
                        const next = event.target.value;
                        if (!takeawayDraft.trim() && next.trim()) setLogTakeawayToJournal(true);
                        setTakeawayDraft(next);
                      }}
                      onKeyDown={(event) => onTakeawayEnter(event, item)}
                      maxLength={400}
                      autoFocus
                      className={INPUT_CLASS}
                    />
                    <label className="flex min-h-11 items-center gap-2 font-body text-[13px] text-on-surface">
                      <input
                        type="checkbox"
                        checked={logTakeawayToJournal}
                        onChange={(event) => setLogTakeawayToJournal(event.target.checked)}
                        className={`h-4 w-4 rounded border-outline bg-surface ${FOCUS_CLASS}`}
                      />
                      Save takeaway to today’s journal
                    </label>
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        className={PRIMARY_PILL_CLASS}
                        onClick={() => void markDone(item, takeawayDraft, logTakeawayToJournal)}
                      >
                        Save & mark done
                      </button>
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => void markDone(item, '', false)}
                      >
                        Mark done without note
                      </button>
                      <button
                        type="button"
                        className={QUIET_PILL_CLASS}
                        onClick={() => {
                          setTakeawayId(null);
                          setTakeawayDraft('');
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
