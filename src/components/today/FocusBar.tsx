'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import { formatFocusClock } from '@/components/AmbientTabController';
import { useOS } from '@/components/OSProvider';
import { formatMinutes } from '@/lib/format';
import { useWakeLock } from '@/lib/hooks/useWakeLock';
import type { ActiveFocusSession, FocusKind, FocusMode, Goal, OSPayload, Task } from '@/types/os';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT_CLASS = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const CHIP_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border px-3.5 font-body text-[13px] transition-colors duration-100 ${FOCUS_CLASS}`;
const PRIMARY_PILL_CLASS = `inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const SECONDARY_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-4 text-[13px] font-medium text-on-surface transition-colors duration-100 hover:border-outline hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const QUIET_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full px-3 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;

const KIND_OPTIONS: ReadonlyArray<{ value: FocusKind; label: string }> = [
  { value: 'deep_work', label: 'Deep work' },
  { value: 'study', label: 'Study' },
  { value: 'reading', label: 'Reading' },
  { value: 'building', label: 'Building' },
];

const KIND_LABEL: Record<FocusKind, string> = {
  deep_work: 'Deep work',
  study: 'Study',
  reading: 'Reading',
  building: 'Building',
};

const PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  mode: FocusMode;
  plannedMin: number | null;
}> = [
  { id: '25', label: '25m', mode: 'pomodoro', plannedMin: 25 },
  { id: '45', label: '45m', mode: 'countdown', plannedMin: 45 },
  { id: '50', label: '50m', mode: 'countdown', plannedMin: 50 },
  { id: '60', label: '60m', mode: 'countdown', plannedMin: 60 },
  { id: '90', label: '90m', mode: 'countdown', plannedMin: 90 },
  { id: 'stopwatch', label: 'Stopwatch', mode: 'stopwatch', plannedMin: null },
];

const QUICK_PRESET_IDS = new Set(['25', '50']);
const DEFAULT_PRESET_ID = '50';
const PIP_TEXT = '#E5E2E1';

interface DocumentPictureInPictureLike {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
  readonly window: Window | null;
}

interface WindowWithDocumentPiP extends Window {
  documentPictureInPicture?: DocumentPictureInPictureLike;
}

interface PipLiveState {
  activeFocus: ActiveFocusSession | null;
  data: OSPayload | null;
  pauseFocus: () => void;
  resumeFocus: () => void;
  logWater: (
    amountMl: number,
    dayDate?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  completeFocus: (options?: Record<string, never>) => Promise<{ ok: boolean; error?: string }>;
  requestFinish: () => void;
}

function isImeComposing(event: KeyboardEvent<HTMLInputElement>): boolean {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

function elapsedFocusMs(session: ActiveFocusSession, now = Date.now()): number {
  if (session.pausedAt) return Math.max(0, session.accumulatedMs);
  const started = Date.parse(session.startedAt);
  const extra = Number.isFinite(started) ? Math.max(0, now - started) : 0;
  return Math.max(0, session.accumulatedMs + extra);
}

function clockLabel(session: ActiveFocusSession, now: number): string {
  const elapsed = elapsedFocusMs(session, now);
  if (session.mode === 'stopwatch' || session.plannedMin == null) {
    return formatClock(elapsed);
  }
  const remaining = session.plannedMin * 60_000 - elapsed;
  if (remaining >= 0) return formatClock(remaining);
  return `+${formatClock(-remaining)}`;
}

function chipTone(selected: boolean): string {
  return selected
    ? 'border-outline bg-surface-container-high text-on-surface'
    : 'border-outline-subtle bg-surface-container-low text-on-surface-variant hover:border-outline hover:text-on-surface';
}

function openTodayMits(tasks: Task[], todayDate: string): Task[] {
  return tasks
    .filter(
      (task) =>
        task.is_priority === true &&
        task.scheduled_date === todayDate &&
        task.status === 'todo',
    )
    .sort((a, b) => (a.priority_slot ?? 9) - (b.priority_slot ?? 9));
}

function getDocumentPiP(): DocumentPictureInPictureLike | null {
  if (typeof window === 'undefined') return null;
  if (!('documentPictureInPicture' in window)) return null;
  return (window as WindowWithDocumentPiP).documentPictureInPicture ?? null;
}

function subscribePipSupport(): () => void {
  return () => undefined;
}

function getPipSupportSnapshot(): boolean {
  return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
}

function getPipSupportServerSnapshot(): boolean {
  return false;
}

function toScore(value: number | string | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function recoveryPipColor(score: number | null): string {
  if (score == null) return PIP_TEXT;
  if (score >= 67) return '#1FD66C';
  if (score >= 34) return '#F59E0B';
  return '#EF4444';
}

function bottleFillLabel(data: OSPayload): string {
  const size = data.hydration.bottleSizeMl || 500;
  const filled = size > 0 ? data.hydration.todayMl / size : 0;
  const rounded = Math.round(filled * 10) / 10;
  const filledText = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${filledText}/${data.hydration.goalBottles || 7}`;
}

function setPipText(doc: Document, id: string, value: string) {
  const el = doc.getElementById(id);
  if (el) el.textContent = value;
}

const PIP_BUTTON_CSS =
  `min-height:44px;border:1px solid #47464B;border-radius:999px;background:#1C1B1C;color:${PIP_TEXT};padding:0 14px;font:inherit;cursor:pointer;`;

function flashPipWater(doc: Document) {
  const waterBtn = doc.getElementById('pip-water-add');
  const waterEl = doc.getElementById('pip-water');
  if (waterBtn) {
    waterBtn.style.borderColor = '#22D3EE';
    waterBtn.style.color = '#22D3EE';
  }
  if (waterEl) waterEl.style.color = '#22D3EE';
  window.setTimeout(() => {
    if (waterBtn) {
      waterBtn.style.borderColor = '#47464B';
      waterBtn.style.color = PIP_TEXT;
    }
  }, 700);
}

function mountPipDocument(pip: Window, liveRef: { current: PipLiveState }) {
  const doc = pip.document;
  doc.title = 'Focus';
  doc.body.replaceChildren();
  doc.body.style.cssText =
    `margin:0;padding:12px 14px;background:#0E0E0E;color:${PIP_TEXT};font-family:system-ui,sans-serif;box-sizing:border-box;`;

  const clock = doc.createElement('div');
  clock.id = 'pip-clock';
  clock.style.cssText = 'font-variant-numeric:tabular-nums;font-size:28px;line-height:1.1;';

  const subject = doc.createElement('div');
  subject.id = 'pip-subject';
  subject.style.cssText =
    'margin-top:4px;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';

  const meta = doc.createElement('div');
  meta.style.cssText = 'margin-top:8px;display:flex;gap:12px;align-items:center;font-size:12px;';

  const recovery = doc.createElement('span');
  recovery.id = 'pip-recovery';

  const water = doc.createElement('span');
  water.id = 'pip-water';
  water.style.color = '#22D3EE';

  meta.append(recovery, water);

  const actions = doc.createElement('div');
  actions.style.cssText = 'margin-top:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;';

  const toggle = doc.createElement('button');
  toggle.id = 'pip-toggle';
  toggle.type = 'button';
  toggle.style.cssText = PIP_BUTTON_CSS;
  toggle.addEventListener('click', () => {
    const session = liveRef.current.activeFocus;
    if (!session) return;
    if (session.pausedAt) liveRef.current.resumeFocus();
    else liveRef.current.pauseFocus();
  });

  const waterAdd = doc.createElement('button');
  waterAdd.id = 'pip-water-add';
  waterAdd.type = 'button';
  waterAdd.textContent = '+1';
  waterAdd.setAttribute('aria-label', 'Log one water bottle');
  waterAdd.style.cssText = PIP_BUTTON_CSS;
  waterAdd.addEventListener('click', () => {
    void (async () => {
      const live = liveRef.current;
      const payload = live.data;
      if (!payload) return;
      const bottleSizeMl = payload.hydration.bottleSizeMl || 500;
      const result = await live.logWater(bottleSizeMl, payload.todayDate);
      if (!result.ok) return;
      flashPipWater(doc);
      const latest = liveRef.current.data ?? payload;
      const todayMl =
        latest.hydration.todayMl > payload.hydration.todayMl
          ? latest.hydration.todayMl
          : payload.hydration.todayMl + bottleSizeMl;
      updatePipDocument(pip, {
        ...liveRef.current,
        data: {
          ...latest,
          hydration: { ...latest.hydration, todayMl },
        },
      });
    })();
  });

  const endBtn = doc.createElement('button');
  endBtn.id = 'pip-end';
  endBtn.type = 'button';
  endBtn.textContent = 'End';
  endBtn.style.cssText = PIP_BUTTON_CSS;
  endBtn.addEventListener('click', () => {
    const session = liveRef.current.activeFocus;
    if (!session) return;
    window.focus();
    liveRef.current.requestFinish();
  });

  actions.append(toggle, waterAdd, endBtn);
  doc.body.append(clock, subject, meta, actions);
}

function updatePipDocument(pip: Window, live: PipLiveState) {
  const session = live.activeFocus;
  const data = live.data;
  if (!session || !data || pip.closed) return;
  const doc = pip.document;
  setPipText(doc, 'pip-clock', formatFocusClock(session, Date.now()));
  setPipText(doc, 'pip-subject', session.subject);
  const score = toScore(data.currentVitals.primary?.recovery_score);
  const recoveryEl = doc.getElementById('pip-recovery');
  if (recoveryEl) {
    recoveryEl.textContent = score == null ? 'Recovery —' : `Recovery ${Math.round(score)}%`;
    recoveryEl.style.color = recoveryPipColor(score);
  }
  setPipText(doc, 'pip-water', bottleFillLabel(data));
  setPipText(doc, 'pip-toggle', session.pausedAt ? 'Resume' : 'Pause');
}

export function FocusBar() {
  const {
    data,
    insights,
    activeFocus,
    startFocus,
    pauseFocus,
    resumeFocus,
    discardFocus,
    completeFocus,
    deleteStudySession,
    toggleTaskComplete,
    logWater,
  } = useOS();
  useWakeLock(Boolean(activeFocus && !activeFocus.pausedAt));
  const subjectId = useId();
  const mitSelectId = useId();
  const goalSelectId = useId();
  const noteId = useId();
  const markMitId = useId();
  const optionsId = useId();

  const [presetId, setPresetId] = useState(DEFAULT_PRESET_ID);
  const [kind, setKind] = useState<FocusKind>('deep_work');
  const [subject, setSubject] = useState('');
  const [subjectTouched, setSubjectTouched] = useState(false);
  const [taskId, setTaskId] = useState<string>('');
  const [goalId, setGoalId] = useState<string>('');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [blocksOpen, setBlocksOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [finishOpen, setFinishOpen] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [discardConfirm, setDiscardConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [markMitDone, setMarkMitDone] = useState(false);
  const pipSupported = useSyncExternalStore(
    subscribePipSupport,
    getPipSupportSnapshot,
    getPipSupportServerSnapshot,
  );
  const pipWindowRef = useRef<Window | null>(null);
  const pipLiveRef = useRef<PipLiveState>({
    activeFocus: null,
    data: null,
    pauseFocus: () => undefined,
    resumeFocus: () => undefined,
    logWater: async () => ({ ok: false }),
    completeFocus: async () => ({ ok: false }),
    requestFinish: () => undefined,
  });

  const todayDate = data?.todayDate ?? '';
  const todayMits = useMemo(
    () => (data ? openTodayMits(data.tasks, data.todayDate) : []),
    [data],
  );
  const activeGoals = useMemo(
    () => (data?.goals ?? []).filter((goal) => goal.status === 'active'),
    [data?.goals],
  );
  const goalsById = useMemo(() => {
    const map = new Map<string, Goal>();
    for (const goal of data?.goals ?? []) map.set(goal.id, goal);
    return map;
  }, [data?.goals]);
  const selectedMit = todayMits.find((task) => task.id === taskId) ?? null;
  const defaultSubject = selectedMit?.title || 'Deep work';
  const subjectValue = subjectTouched ? subject : defaultSubject;
  const linkedOpenTask =
    activeFocus?.taskId != null
      ? (data?.tasks.find((task) => task.id === activeFocus.taskId && task.status === 'todo') ?? null)
      : null;
  const circadian = insights?.circadianFocusWindow;
  const showCircadianHint = Boolean(
    circadian?.bestBucket &&
      circadian.label &&
      circadian.avgFocus != null &&
      circadian.ratedSessions >= circadian.minRequired,
  );

  const todaySessions = useMemo(
    () =>
      (data?.studySessions ?? [])
        .filter((session) => session.day_date === todayDate)
        .slice()
        .sort((a, b) => (a.started_at < b.started_at ? 1 : -1)),
    [data?.studySessions, todayDate],
  );
  const todayFocusMin = todaySessions.reduce((acc, session) => acc + session.duration_min, 0);

  useEffect(() => {
    pipLiveRef.current = {
      activeFocus,
      data,
      pauseFocus,
      resumeFocus,
      logWater,
      completeFocus,
      requestFinish: () => {
        setFinishOpen(true);
        setDiscardConfirm(false);
        setFinishError(null);
      },
    };
  }, [activeFocus, completeFocus, data, logWater, pauseFocus, resumeFocus]);

  useEffect(() => {
    if (!activeFocus || activeFocus.pausedAt) return;
    const timeout = window.setTimeout(() => setNow(Date.now()), 0);
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.clearTimeout(timeout);
      window.clearInterval(interval);
    };
  }, [activeFocus]);

  useEffect(() => {
    const pip = pipWindowRef.current;
    if (!pip || pip.closed) return;
    if (!activeFocus) {
      pip.close();
      pipWindowRef.current = null;
      return;
    }
    updatePipDocument(pip, pipLiveRef.current);
  }, [activeFocus, data]);

  useEffect(() => {
    if (!activeFocus) return;
    const interval = window.setInterval(() => {
      const pip = pipWindowRef.current;
      if (!pip || pip.closed) {
        pipWindowRef.current = null;
        return;
      }
      updatePipDocument(pip, pipLiveRef.current);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [activeFocus]);

  useEffect(() => {
    return () => {
      const pip = pipWindowRef.current;
      if (pip && !pip.closed) pip.close();
      pipWindowRef.current = null;
    };
  }, []);

  function resetFinishState() {
    setFinishOpen(false);
    setRating(null);
    setNote('');
    setFinishError(null);
    setDiscardConfirm(false);
    setSaving(false);
    setMarkMitDone(false);
  }

  if (!data) return null;

  const preset = PRESETS.find((item) => item.id === presetId) ?? PRESETS[2];
  const extraPreset = QUICK_PRESET_IDS.has(presetId)
    ? null
    : (PRESETS.find((item) => item.id === presetId) ?? null);
  const linkedGoal = activeFocus?.goalId ? goalsById.get(activeFocus.goalId) : undefined;
  const idlePresets = extraPreset
    ? [...PRESETS.filter((item) => QUICK_PRESET_IDS.has(item.id)), extraPreset]
    : PRESETS.filter((item) => QUICK_PRESET_IDS.has(item.id));

  function handleMitChange(nextId: string) {
    setTaskId(nextId);
    const mit = todayMits.find((task) => task.id === nextId);
    if (mit && !subjectTouched) {
      setSubject(mit.title);
    }
    if (mit?.goal_id) {
      setGoalId(mit.goal_id);
    }
  }

  function handleStart() {
    const nextSubject = subjectValue.trim() || defaultSubject;
    resetFinishState();
    startFocus({
      subject: nextSubject,
      mode: preset.mode,
      plannedMin: preset.plannedMin,
      kind,
      taskId: taskId || null,
      goalId: goalId || null,
    });
  }

  function handleSubjectEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && !isImeComposing(event)) {
      event.preventDefault();
      handleStart();
    }
  }

  async function handleSaveSession(allowShort = false) {
    const shouldMarkMit = markMitDone;
    const linked = linkedOpenTask;
    setSaving(true);
    setFinishError(null);
    const result = await completeFocus({
      focusRating: rating,
      notes: note.trim() || null,
      allowShort,
    });
    if (!result.ok) {
      setSaving(false);
      setFinishError(result.error || 'Could not save this session.');
      return;
    }
    if (shouldMarkMit && linked) {
      const marked = await toggleTaskComplete(linked.id, true, todayDate);
      if (!marked.ok) {
        setSaving(false);
        resetFinishState();
        setDeleteError(marked.error || 'Session saved, but the linked task could not be marked done.');
        return;
      }
    }
    setSaving(false);
    resetFinishState();
  }

  function handleDiscard() {
    if (!activeFocus) return;
    const elapsed = elapsedFocusMs(activeFocus, Date.now());
    if (elapsed > 60_000 && !discardConfirm) {
      setDiscardConfirm(true);
      return;
    }
    resetFinishState();
    discardFocus();
  }

  async function handleDeleteSession(id: string) {
    setDeleteError(null);
    const result = await deleteStudySession(id);
    if (!result.ok) setDeleteError(result.error || 'Could not remove this block.');
  }

  async function openPip() {
    const api = getDocumentPiP();
    if (!api) return;
    const existing = pipWindowRef.current;
    if (existing && !existing.closed) {
      existing.focus();
      updatePipDocument(existing, pipLiveRef.current);
      return;
    }
    try {
      const pip = await api.requestWindow({ width: 340, height: 210 });
      pipWindowRef.current = pip;
      mountPipDocument(pip, pipLiveRef);
      pip.addEventListener('pagehide', () => {
        if (pipWindowRef.current === pip) pipWindowRef.current = null;
      });
      updatePipDocument(pip, pipLiveRef.current);
    } catch {
      pipWindowRef.current = null;
    }
  }

  if (activeFocus) {
    const paused = Boolean(activeFocus.pausedAt);
    const elapsed = elapsedFocusMs(activeFocus, now);
    const tooShort = elapsed < 30_000;
    return (
      <section
        aria-label="Active focus session"
        className="rounded-2xl border border-outline bg-surface-container p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="font-mono text-[28px] tabular-nums text-on-surface sm:text-[32px]">
              {clockLabel(activeFocus, now)}
            </p>
            <p className="mt-1 truncate font-body text-[15px] text-on-surface">
              {activeFocus.subject}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-2 font-body text-[13px] text-on-surface-muted">
              <span>{KIND_LABEL[activeFocus.kind]}</span>
              {activeFocus.plannedMin != null ? (
                <span className="font-mono tabular-nums">{activeFocus.plannedMin}m</span>
              ) : (
                <span>Stopwatch</span>
              )}
              {linkedGoal ? (
                <span className="rounded-full border border-outline-subtle px-2 py-0.5 font-body text-[11px] text-on-surface-muted">
                  {linkedGoal.title}
                </span>
              ) : null}
              {paused ? (
                <span className="rounded-full border border-outline-subtle px-2 py-0.5 font-mono text-[11px] text-on-surface">
                  Paused
                </span>
              ) : null}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {paused ? (
              <button type="button" className={SECONDARY_PILL_CLASS} onClick={resumeFocus}>
                Resume
              </button>
            ) : (
              <button type="button" className={SECONDARY_PILL_CLASS} onClick={pauseFocus}>
                Pause
              </button>
            )}
            {pipSupported ? (
              <button type="button" className={QUIET_PILL_CLASS} onClick={() => void openPip()}>
                Float
              </button>
            ) : null}
            <button
              type="button"
              className={PRIMARY_PILL_CLASS}
              onClick={() => {
                setFinishOpen((open) => !open);
                setDiscardConfirm(false);
              }}
            >
              End & log
            </button>
            <button type="button" className={QUIET_PILL_CLASS} onClick={handleDiscard}>
              {discardConfirm ? 'Confirm discard' : 'Discard'}
            </button>
          </div>
        </div>

        {discardConfirm ? (
          <p className="mt-3 font-body text-[13px] text-on-surface-variant">
            Discard this session without logging?{' '}
            <button
              type="button"
              className={`underline decoration-outline underline-offset-2 ${FOCUS_CLASS}`}
              onClick={() => setDiscardConfirm(false)}
            >
              Keep going
            </button>
          </p>
        ) : null}

        {finishOpen ? (
          <div className="mt-4 rounded-xl border border-outline-subtle bg-surface-container-low p-3 sm:p-4">
            <p className="font-body text-[13px] text-on-surface-variant">Focus rating (optional)</p>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Focus rating">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={rating === value}
                  className={`${CHIP_CLASS} min-w-11 font-mono tabular-nums ${chipTone(rating === value)}`}
                  onClick={() => setRating((current) => (current === value ? null : value))}
                >
                  {value}
                </button>
              ))}
            </div>
            <label htmlFor={noteId} className="mt-3 block font-body text-[13px] text-on-surface-variant">
              Note (optional)
            </label>
            <input
              id={noteId}
              value={note}
              maxLength={280}
              onChange={(event) => setNote(event.target.value)}
              placeholder="One line about this block"
              className={`${INPUT_CLASS} mt-1.5`}
            />
            {linkedOpenTask ? (
              <label
                htmlFor={markMitId}
                className="mt-3 flex min-h-11 items-center gap-2 font-body text-[13px] text-on-surface"
              >
                <input
                  id={markMitId}
                  type="checkbox"
                  checked={markMitDone}
                  onChange={(event) => setMarkMitDone(event.target.checked)}
                  className={`h-4 w-4 rounded border-outline bg-surface ${FOCUS_CLASS}`}
                />
                Also mark &apos;{linkedOpenTask.title}&apos; done
              </label>
            ) : null}
            {tooShort ? (
              <p className="mt-2 font-body text-[13px] text-on-surface-variant">
                This block is under 30 seconds. Keep running, discard, or log 1 min anyway.
              </p>
            ) : null}
            {finishError ? (
              <p role="alert" className="mt-2 font-body text-[13px] text-on-surface-variant">
                {finishError}
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
              {tooShort ? (
                <>
                  <button
                    type="button"
                    className={SECONDARY_PILL_CLASS}
                    disabled={saving}
                    onClick={() => void handleSaveSession(true)}
                  >
                    {saving ? 'Saving…' : 'Log 1 min anyway'}
                  </button>
                  <button
                    type="button"
                    className={QUIET_PILL_CLASS}
                    onClick={() => setFinishOpen(false)}
                  >
                    Keep running
                  </button>
                  <button type="button" className={QUIET_PILL_CLASS} onClick={handleDiscard}>
                    Discard
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={PRIMARY_PILL_CLASS}
                    disabled={saving}
                    onClick={() => void handleSaveSession()}
                  >
                    {saving ? 'Saving…' : 'Save session'}
                  </button>
                  <button
                    type="button"
                    className={QUIET_PILL_CLASS}
                    onClick={() => setFinishOpen(false)}
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <section
      aria-label="Focus"
      className="rounded-2xl border border-outline-subtle bg-surface/85 p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={subjectId} className="sr-only">
          Subject
        </label>
        <input
          id={subjectId}
          value={subjectValue}
          maxLength={80}
          onChange={(event) => {
            setSubjectTouched(true);
            setSubject(event.target.value);
          }}
          onKeyDown={handleSubjectEnter}
          placeholder="What are you focusing on?"
          className={`${INPUT_CLASS} min-w-[160px] flex-1`}
        />
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Duration">
          {idlePresets.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={presetId === item.id}
              className={`${CHIP_CLASS} ${chipTone(presetId === item.id)}`}
              onClick={() => setPresetId(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          data-focus-start=""
          className={PRIMARY_PILL_CLASS}
          onClick={handleStart}
        >
          Start focus
        </button>
        <button
          type="button"
          className={QUIET_PILL_CLASS}
          aria-expanded={optionsOpen}
          aria-controls={optionsId}
          onClick={() => setOptionsOpen((open) => !open)}
        >
          Options
        </button>
      </div>

      <div
        id={optionsId}
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
          optionsOpen ? 'mt-4 grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="overflow-hidden" inert={!optionsOpen}>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="More durations">
              {PRESETS.filter((item) => !QUICK_PRESET_IDS.has(item.id)).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={presetId === item.id}
                  className={`${CHIP_CLASS} ${chipTone(presetId === item.id)}`}
                  onClick={() => setPresetId(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Focus kind">
              {KIND_OPTIONS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={kind === item.value}
                  className={`${CHIP_CLASS} ${chipTone(kind === item.value)}`}
                  onClick={() => setKind(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {showCircadianHint && circadian?.label && circadian.avgFocus != null ? (
              <p className="font-body text-[12px] text-on-surface-muted">
                Best focus window · {circadian.label} ({circadian.avgFocus.toFixed(1)}/5, n=
                {circadian.ratedSessions})
              </p>
            ) : null}
            <div
              className={`grid grid-cols-1 gap-3 ${
                activeGoals.length > 0 ? 'sm:grid-cols-2' : ''
              }`}
            >
              <div>
                <label htmlFor={mitSelectId} className="font-body text-[12px] text-on-surface-muted">
                  Linked MIT
                </label>
                <select
                  id={mitSelectId}
                  value={taskId}
                  onChange={(event) => handleMitChange(event.target.value)}
                  className={`${INPUT_CLASS} mt-1.5`}
                >
                  <option value="">None</option>
                  {todayMits.map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.priority_slot ?? '·'} · {task.title}
                    </option>
                  ))}
                </select>
              </div>
              {activeGoals.length > 0 ? (
                <div>
                  <label htmlFor={goalSelectId} className="font-body text-[12px] text-on-surface-muted">
                    Horizon
                  </label>
                  <select
                    id={goalSelectId}
                    value={goalId}
                    onChange={(event) => setGoalId(event.target.value)}
                    className={`${INPUT_CLASS} mt-1.5`}
                  >
                    <option value="">None</option>
                    {activeGoals.map((goal) => (
                      <option key={goal.id} value={goal.id}>
                        {goal.title}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {deleteError ? (
        <p role="alert" className="mt-3 font-body text-[13px] text-on-surface-variant">
          {deleteError}
        </p>
      ) : null}

      {insights?.deepWorkStats && insights.deepWorkStats.sampleSessions > 0 ? (
        <p className="mt-3 font-mono text-[12px] tabular-nums text-on-surface-muted">
          Deep work
          {insights.deepWorkStats.ratioPct != null
            ? ` ${Math.round(insights.deepWorkStats.ratioPct)}%`
            : ' —'}
          {insights.deepWorkStats.longestBlockMin != null
            ? ` · longest ${formatMinutes(insights.deepWorkStats.longestBlockMin)}`
            : ''}
        </p>
      ) : null}

      {todaySessions.length > 0 ? (
        <div className="mt-4">
          <button
            type="button"
            className={`inline-flex min-h-11 items-center font-mono text-[12px] tabular-nums text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
            aria-expanded={blocksOpen}
            onClick={() => setBlocksOpen((open) => !open)}
          >
            {formatMinutes(todayFocusMin)} logged today ({todaySessions.length}{' '}
            {todaySessions.length === 1 ? 'block' : 'blocks'})
          </button>
          {blocksOpen ? (
            <ul className="mt-2 flex flex-col gap-1.5">
              {todaySessions.map((session) => (
                <li
                  key={session.id}
                  className="flex min-h-11 items-center justify-between gap-3 font-body text-[13px] text-on-surface-variant"
                >
                  <span className="min-w-0 truncate">{session.subject}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">
                      {formatMinutes(session.duration_min)}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${session.subject}`}
                      className={`inline-flex min-h-11 min-w-11 items-center justify-center text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
                      onClick={() => void handleDeleteSession(session.id)}
                    >
                      ×
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {todaySessions.slice(0, 6).map((session) => (
                <span
                  key={session.id}
                  className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-outline-subtle bg-surface-container-low px-2 py-0.5 font-mono text-[11px] tabular-nums text-on-surface-muted"
                >
                  {session.subject} · {formatMinutes(session.duration_min)}
                  <button
                    type="button"
                    aria-label={`Remove ${session.subject}`}
                    className={`inline-flex h-4 w-4 items-center justify-center text-[16px] leading-none text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
                    onClick={() => void handleDeleteSession(session.id)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
