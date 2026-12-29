'use client';

import { Suspense, useState, type ReactNode, type SubmitEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  BookOpen,
  CalendarClock,
  ChevronDown,
  Download,
  Dumbbell,
  ListChecks,
  LogOut,
  Plus,
  RefreshCw,
  Trash,
  X,
} from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useOS } from '@/components/OSProvider';
import { formatLastSynced, formatLiters } from '@/lib/format';
import { EQUIPMENT_LABELS, MUSCLE_LABELS } from '@/lib/gym/catalog';
import type { EquipmentType, MuscleGroup, OSPayload, Profile } from '@/types/os';

const SECTIONS = [
  { id: 'whoop-sync', label: 'WHOOP Sync' },
  { id: 'profile-goals', label: 'Profile & Goals' },
  { id: 'exercises-data', label: 'Exercises & Data' },
  { id: 'account', label: 'Account' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

const CARD = 'flex scroll-mt-32 flex-col gap-5 rounded-2xl border border-outline bg-surface p-5 sm:p-6';
const CARD_TITLE = 'font-body text-[16px] leading-6 font-medium text-on-surface';
const CARD_DESC = 'font-body text-[13px] leading-5 text-on-surface-muted';
const LABEL = 'font-body text-[12px] leading-4 font-medium text-on-surface-muted';
const INPUT_BASE =
  'w-full rounded-lg border border-outline bg-surface-container-low px-3.5 py-2 text-[14px] leading-5 text-on-surface transition-colors duration-100 placeholder:text-on-surface-muted/60 focus:border-primary focus:outline-none';
const INPUT = `${INPUT_BASE} font-body`;
const INPUT_NUM = `${INPUT_BASE} font-mono tabular-nums`;
const BTN_BASE =
  'inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg px-4 py-2 font-body text-[14px] leading-5 font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-50';
const BTN_OUTLINE = `${BTN_BASE} border border-outline bg-transparent text-on-surface hover:bg-surface-container-low`;
const BTN_SECONDARY = `${BTN_BASE} border border-outline bg-surface-container-high text-on-surface hover:bg-surface-container`;
const BTN_PRIMARY = `${BTN_BASE} bg-primary text-on-primary hover:opacity-90`;
const CARD_FOOTER = 'flex flex-wrap items-center justify-between gap-3 border-t border-outline-subtle pt-4';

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
        <p
          role="alert"
          className="rounded-lg border border-outline bg-surface-container-low px-3 py-2 font-body text-[13px] leading-5 text-on-surface"
        >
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
  const { data, loading, error, refresh } = useOS();
  const [active, setActive] = useState<SectionId>('whoop-sync');
  const whoopParam = searchParams.get('whoop');

  return (
    <div className="grid grid-cols-1 gap-10 pt-2 lg:grid-cols-12">
      <aside className="flex flex-col gap-6 lg:sticky lg:top-28 lg:col-span-3 lg:self-start">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-[28px] leading-[34px] text-on-surface">Settings</h1>
          <p className="font-body text-[13px] leading-5 text-on-surface-muted">System &amp; calibration</p>
        </div>

        <nav aria-label="Settings sections" className="flex flex-col border-l border-outline-subtle">
          {SECTIONS.map((section) => {
            const isActive = active === section.id;
            return (
              <a
                key={section.id}
                href={`#${section.id}`}
                onClick={() => setActive(section.id)}
                aria-current={isActive ? 'location' : undefined}
                className={`-ml-px border-l py-2 pl-4 font-body text-[14px] leading-5 font-medium transition-colors duration-100 ${
                  isActive
                    ? 'border-primary text-on-surface'
                    : 'border-transparent text-on-surface-muted hover:text-on-surface'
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
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-outline bg-surface px-5 py-4 text-[14px] text-on-surface-variant"
          >
            <span>{error}</span>
            <button type="button" onClick={() => void refresh({ autoSync: false })} className={BTN_OUTLINE}>
              Retry
            </button>
          </div>
        ) : null}

        {data ? (
          <>
            <WhoopCard data={data} whoopParam={whoopParam} />
            <ProfileCard profile={data.profile} />
            <ExercisesDataCard data={data} />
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

function WhoopCard({ data, whoopParam }: { data: OSPayload; whoopParam: string | null }) {
  const router = useRouter();
  const { syncing, syncMode, syncWhoop } = useOS();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const { connected, lastSyncedAt, syncError } = data.whoop;
  const oauth =
    whoopParam && Object.prototype.hasOwnProperty.call(OAUTH_MESSAGES, whoopParam)
      ? OAUTH_MESSAGES[whoopParam]
      : null;

  async function handleSync(mode: 'incremental' | 'backfill') {
    setFeedback(null);
    const result = await syncWhoop(mode);
    setFeedback(
      result.ok
        ? {
            ok: true,
            text: `${result.syncedDays ?? 0} days, ${result.syncedWorkouts ?? 0} workouts synced`,
          }
        : { ok: false, text: result.error || 'WHOOP sync failed' },
    );
  }

  const incrementalBusy = syncing && syncMode === 'incremental';
  const backfillBusy = syncing && syncMode === 'backfill';

  return (
    <section id="whoop-sync" aria-labelledby="whoop-sync-title" className={CARD}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="whoop-sync-title" className={CARD_TITLE}>
            WHOOP Cloud Sync
          </h2>
          <p className={CARD_DESC}>Automated recovery, sleep, strain, and workout ingestion.</p>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full border border-outline-subtle bg-background px-3 py-1 font-body text-[12px] leading-4 font-medium text-on-surface">
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${connected ? 'bg-recovery-green' : 'border border-on-surface-muted'}`}
          />
          {connected ? 'Connected' : 'Disconnected'}
        </span>
      </header>

      {oauth ? (
        <div
          role={oauth.ok ? 'status' : 'alert'}
          className="flex items-start justify-between gap-3 rounded-lg border border-outline bg-surface-container-low px-4 py-3"
        >
          <p className="flex items-start gap-2.5 font-body text-[13px] leading-5 text-on-surface">
            <span
              aria-hidden="true"
              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${oauth.ok ? 'bg-recovery-green' : 'bg-on-surface-muted'}`}
            />
            {oauth.text}
          </p>
          <button
            type="button"
            onClick={() => router.replace('/settings', { scroll: false })}
            aria-label="Dismiss WHOOP connection message"
            className="rounded-lg p-1 text-on-surface-muted transition-colors duration-100 hover:text-on-surface"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {syncError && !feedback ? (
        <p role="alert" className="font-body text-[13px] leading-5 text-on-surface-variant">
          Background sync did not complete: {syncError}
        </p>
      ) : null}

      <div className={`${CARD_FOOTER} gap-4`}>
        <div className="flex flex-col gap-0.5">
          <span className={LABEL}>Last synced</span>
          <span className="font-mono text-[14px] leading-5 text-on-surface tabular-nums">
            {formatLastSynced(lastSyncedAt)}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <a href="/api/whoop/connect" className={BTN_OUTLINE}>
            Connect / Reconnect WHOOP
          </a>
          <button
            type="button"
            onClick={() => void handleSync('incremental')}
            disabled={syncing || !connected}
            className={BTN_SECONDARY}
          >
            <RefreshCw className={`h-4 w-4 ${incrementalBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
            {incrementalBusy ? 'Syncing…' : 'Sync now'}
          </button>
          <button
            type="button"
            onClick={() => void handleSync('backfill')}
            disabled={syncing || !connected}
            title="Pull the last 90 days of WHOOP history"
            className={BTN_SECONDARY}
          >
            {backfillBusy ? (
              <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <CalendarClock className="h-4 w-4" aria-hidden="true" />
            )}
            {backfillBusy ? 'Backfilling…' : 'Backfill 90 days'}
          </button>
        </div>
      </div>

      <FeedbackLine feedback={feedback} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Profile & Goals                                                     */
/* ------------------------------------------------------------------ */

interface ProfileForm {
  display_name: string;
  daily_water_goal_ml: string;
  weight_lb: string;
  height_in: string;
  max_hr: string;
  manifesto: string;
}

function toProfileForm(profile: Profile): ProfileForm {
  const str = (v: number | null | undefined) => (v == null ? '' : String(Number(v)));
  return {
    display_name: profile.display_name ?? '',
    daily_water_goal_ml: str(profile.daily_water_goal_ml),
    weight_lb: str(profile.weight_lb),
    height_in: str(profile.height_in),
    max_hr: str(profile.max_hr),
    manifesto: profile.manifesto ?? '',
  };
}

interface ProfilePatch {
  display_name: string;
  daily_water_goal_ml: number;
  weight_lb: number | null;
  height_in: number | null;
  max_hr: number;
  manifesto: string;
}

function parseRange(raw: string, min: number, max: number, integer: boolean): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  if (integer && !Number.isInteger(n)) return null;
  return integer ? n : Math.round(n * 10) / 10;
}

function validateProfile(form: ProfileForm): { patch: ProfilePatch } | { error: string } {
  const displayName = form.display_name.trim();
  if (displayName.length < 1 || displayName.length > 60) {
    return { error: 'Display name must be between 1 and 60 characters.' };
  }
  const water = parseRange(form.daily_water_goal_ml, 1000, 10000, true);
  if (water == null) return { error: 'Daily water goal must be a whole number from 1000 to 10000 ml.' };

  const weight = form.weight_lb.trim() === '' ? null : parseRange(form.weight_lb, 50, 600, false);
  if (form.weight_lb.trim() !== '' && weight == null) {
    return { error: 'Weight must be between 50 and 600 lb.' };
  }
  const height = form.height_in.trim() === '' ? null : parseRange(form.height_in, 36, 96, false);
  if (form.height_in.trim() !== '' && height == null) {
    return { error: 'Height must be between 36 and 96 in.' };
  }
  const maxHr = parseRange(form.max_hr, 120, 230, true);
  if (maxHr == null) return { error: 'Max HR must be a whole number from 120 to 230 bpm.' };

  const manifesto = form.manifesto.trim();
  if (manifesto.length > 280) return { error: 'Focus note must be 280 characters or fewer.' };

  return {
    patch: {
      display_name: displayName,
      daily_water_goal_ml: water,
      weight_lb: weight,
      height_in: height,
      max_hr: maxHr,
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

function ProfileCard({ profile }: { profile: Profile }) {
  const { refresh } = useOS();
  const [draft, setDraft] = useState<Partial<ProfileForm>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const saved = toProfileForm(profile);
  const form: ProfileForm = { ...saved, ...draft };
  const dirty = (Object.keys(draft) as Array<keyof ProfileForm>).some((key) => draft[key] !== saved[key]);

  function update(key: keyof ProfileForm, value: string) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setFeedback(null);
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const result = validateProfile(form);
    if ('error' in result) {
      setFeedback({ ok: false, text: result.error });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(result.patch),
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: await readError(res, 'Unable to save profile settings.') });
        return;
      }
      await refresh({ autoSync: false });
      setDraft({});
      setFeedback({ ok: true, text: 'Profile and goals saved.' });
    } catch (err) {
      setFeedback({ ok: false, text: errorText(err, 'Unable to save profile settings.') });
    } finally {
      setSaving(false);
    }
  }

  const waterPreview = Number(form.daily_water_goal_ml);

  return (
    <section id="profile-goals" aria-labelledby="profile-goals-title" className={CARD}>
      <header className="flex flex-col gap-1">
        <h2 id="profile-goals-title" className={CARD_TITLE}>
          Profile &amp; Goals
        </h2>
        <p className={CARD_DESC}>Body calibration inputs and daily hydration target.</p>
      </header>

      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="flex flex-col gap-5">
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

          <Field
            id="profile-water-goal"
            label="Daily water goal (ml)"
            hint={
              Number.isFinite(waterPreview) && waterPreview > 0
                ? `${formatLiters(waterPreview)} base target before strain adjustments`
                : 'Between 1000 and 10000 ml'
            }
          >
            <input
              id="profile-water-goal"
              name="daily_water_goal_ml"
              type="number"
              inputMode="numeric"
              min={1000}
              max={10000}
              step={50}
              required
              aria-describedby="profile-water-goal-hint"
              value={form.daily_water_goal_ml}
              onChange={(e) => update('daily_water_goal_ml', e.target.value)}
              className={INPUT_NUM}
            />
          </Field>

          <Field id="profile-weight" label="Weight (lb)" hint="Auto-updated from WHOOP body sync">
            <input
              id="profile-weight"
              name="weight_lb"
              type="number"
              inputMode="decimal"
              min={50}
              max={600}
              step={0.1}
              placeholder="Not set"
              aria-describedby="profile-weight-hint"
              value={form.weight_lb}
              onChange={(e) => update('weight_lb', e.target.value)}
              className={INPUT_NUM}
            />
          </Field>

          <Field id="profile-height" label="Height (in)" hint="Auto-updated from WHOOP body sync">
            <input
              id="profile-height"
              name="height_in"
              type="number"
              inputMode="decimal"
              min={36}
              max={96}
              step={0.1}
              placeholder="Not set"
              aria-describedby="profile-height-hint"
              value={form.height_in}
              onChange={(e) => update('height_in', e.target.value)}
              className={INPUT_NUM}
            />
          </Field>

          <Field id="profile-max-hr" label="Max HR (bpm)">
            <input
              id="profile-max-hr"
              name="max_hr"
              type="number"
              inputMode="numeric"
              min={120}
              max={230}
              step={1}
              required
              value={form.max_hr}
              onChange={(e) => update('max_hr', e.target.value)}
              className={INPUT_NUM}
            />
          </Field>

          <Field id="profile-manifesto" label="Focus note / Manifesto">
            <input
              id="profile-manifesto"
              name="manifesto"
              type="text"
              maxLength={280}
              placeholder="Optional personal anchor"
              value={form.manifesto}
              onChange={(e) => update('manifesto', e.target.value)}
              className={INPUT}
            />
          </Field>
        </div>

        <div className={CARD_FOOTER}>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="font-body text-[12px] leading-4 text-on-surface-muted">
              WHOOP auto-syncs on load when the last sync is over 30 minutes old and refreshes body
              measurements.
            </p>
            <FeedbackLine feedback={feedback} />
          </div>
          <div className="flex items-center gap-2.5">
            {dirty && !saving ? (
              <button type="button" onClick={() => setDraft({})} className={BTN_OUTLINE}>
                Discard
              </button>
            ) : null}
            <button type="submit" disabled={saving} className={BTN_PRIMARY}>
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      </form>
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
  value: number;
  unit: string;
  icon: ReactNode;
}) {
  return (
    <div className="relative flex flex-col gap-0.5 rounded-lg border border-outline-subtle bg-surface-container-low p-4 pr-12">
      <dt className={LABEL}>{label}</dt>
      <dd className="font-mono text-[14px] leading-5 text-on-surface tabular-nums">
        {value} {unit}
        <span className="absolute top-1/2 right-4 -translate-y-1/2 text-on-surface-muted" aria-hidden="true">
          {icon}
        </span>
      </dd>
    </div>
  );
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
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
  const base =
    'inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 py-1 font-body text-[12px] font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-50';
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
          className={`${base} border-outline text-on-surface-variant hover:text-on-surface`}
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
  const { refresh } = useOS();
  const [open, setOpen] = useState(false);
  const [exercise, setExercise] = useState<ExerciseForm>(EMPTY_EXERCISE);
  const [adding, setAdding] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const customExercises = data.customExercises;
  const userTemplates = data.workoutTemplates.filter((t) => !t.isBuiltIn);
  const syncedDays = Math.max(
    data.historyMetrics.length,
    data.dayArchive.filter((d) => d.whoop != null).length,
  );
  const journalCount = data.dailyEntries.length;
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
      await refresh({ autoSync: false });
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
      await refresh({ autoSync: false });
      setFeedback({ ok: true, text: `Deleted ${name}.` });
    } catch (err) {
      setFeedback({ ok: false, text: errorText(err, `Unable to delete ${name}.`) });
    } finally {
      setDeletingId(null);
      setConfirmId(null);
    }
  }

  return (
    <section id="exercises-data" aria-labelledby="exercises-data-title" className={CARD}>
      <header className="flex flex-col gap-1">
        <h2 id="exercises-data-title" className={CARD_TITLE}>
          Exercises &amp; Data
        </h2>
        <p className={CARD_DESC}>Custom movement library, workout templates, and full data archive.</p>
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
          label="Journal entries"
          value={journalCount}
          unit={plural(journalCount, 'entry', 'entries')}
          icon={<BookOpen className="h-[18px] w-[18px]" />}
        />
      </dl>

      <div
        id="library-drawer"
        hidden={!open}
        className="rounded-lg border border-outline-subtle bg-surface-container-low p-4 sm:p-5"
      >
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <h3 className="font-body text-[14px] font-medium text-on-surface">Custom exercises</h3>
            {customExercises.length === 0 ? (
              <p className={CARD_DESC}>No custom exercises yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-outline-subtle rounded-lg border border-outline-subtle bg-surface">
                {customExercises.map((ex) => (
                  <li key={ex.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate font-body text-[14px] text-on-surface">{ex.name}</span>
                      <span className="font-mono text-[12px] text-on-surface-muted tabular-nums">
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
              className="flex flex-col gap-4 rounded-lg border border-outline-subtle bg-surface p-4"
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
                    className="h-4 w-4"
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
            <h3 className="font-body text-[14px] font-medium text-on-surface">Custom workout templates</h3>
            {userTemplates.length === 0 ? (
              <p className={CARD_DESC}>
                No custom templates yet. Save one from the{' '}
                <Link href="/workout" className="text-on-surface underline underline-offset-2">
                  Workout
                </Link>{' '}
                page.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-outline-subtle rounded-lg border border-outline-subtle bg-surface">
                {userTemplates.map((tpl) => (
                  <li key={tpl.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate font-body text-[14px] text-on-surface">{tpl.name}</span>
                      <span className="font-mono text-[12px] text-on-surface-muted tabular-nums">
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

      <footer className={CARD_FOOTER}>
        <button
          type="button"
          onClick={() => {
            setOpen((prev) => !prev);
            setConfirmId(null);
          }}
          aria-expanded={open}
          aria-controls="library-drawer"
          className={BTN_OUTLINE}
        >
          {open ? 'Close library' : 'Manage library'}
          <ChevronDown
            className={`h-4 w-4 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
        <div className="flex flex-wrap items-center gap-2.5">
          <a href="/api/export?format=json" download className={BTN_SECONDARY}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Export JSON backup
          </a>
          <a href="/api/export?format=csv" download className={BTN_SECONDARY}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Export daily CSV
          </a>
        </div>
      </footer>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Account                                                             */
/* ------------------------------------------------------------------ */

function AccountCard({ email }: { email: string }) {
  const { signOut } = useOS();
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
              className="font-body text-[13px] leading-5 text-on-surface-muted transition-colors duration-100 hover:text-on-surface"
            >
              Privacy policy
            </Link>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={signingOut}
          className={`${BTN_BASE} ml-auto border border-outline bg-surface-container-low text-recovery-red hover:bg-surface-container`}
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
