'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import {
  ListChecks,
  Repeat,
  Target,
  Timer,
} from 'lucide-react';
import { useOSActions } from '@/components/OSProvider';

import { formatDateShort, formatMinutes } from '@/lib/format';
import {
  playQuietFocusChime,
  subscribeFocusAlertPrefs,
  writeFocusAlertPrefs,
} from '@/lib/focus-alerts';
import type {
  Goal,
  Habit,
  OSPayload,
} from '@/types/os';
import {
  BLOCK_TITLE,
  BTN_SECONDARY,
  CARD_DESC,
  CARD_TITLE,
  FOCUS,
  FeedbackLine,
  INPUT,
  INPUT_NUM,
  LABEL,
  MONO,
  MetricTile,
  SECTION_CARD,
  clipperBookmarklet,
  getFocusAlertPrefsServerSnapshot,
  getFocusAlertPrefsSnapshot,
  parseFocusAlertPrefs,
  errorText,
  plural,
  readError,
  type Feedback,
} from '@/features/settings/settingsShared';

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

export function LifeOSCard({ data }: { data: OSPayload }) {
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
