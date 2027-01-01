'use client';

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type SubmitEvent,
} from 'react';
import Link from 'next/link';
import {
  ChevronDown,
  Activity,
  BookOpen,
  Download,
  Dumbbell,
  ListChecks,
  Plus,
  Upload,
} from 'lucide-react';
import { useOSActions } from '@/components/OSProvider';
import { isSubstantiveWhoopDay } from '@/lib/analytics/insights';
import { formatLast7DaysMarkdown } from '@/lib/os/markdown-export';
import { EQUIPMENT_LABELS, MUSCLE_LABELS } from '@/lib/gym/catalog';
import type {
  EquipmentType,
  MuscleGroup,
  OSPayload,
} from '@/types/os';
import {
  ALERT_BOX,
  BLOCK_TITLE,
  BTN_PRIMARY,
  BTN_QUIET,
  BTN_SECONDARY,
  CARD_DESC,
  CARD_TITLE,
  DeleteButton,
  FOCUS,
  FeedbackLine,
  Field,
  INPUT,
  INPUT_NUM,
  LABEL,
  LAST_EXPORT_EVENT,
  LAST_EXPORT_KEY,
  MONO,
  MetricTile,
  SECTION_CARD,
  backupCaption,
  errorText,
  formatRelativeTime,
  getLastExportServerSnapshot,
  getLastExportSnapshot,
  isRecord,
  plural,
  readCountRows,
  readError,
  readTotalRows,
  readWarnings,
  refreshOS,
  subscribeLastExport,
  type Feedback,
} from '@/features/settings/settingsShared';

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

export function ExercisesDataCard({ data }: { data: OSPayload }) {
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
