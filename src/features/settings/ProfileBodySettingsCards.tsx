'use client';

import Link from 'next/link';
import { useState, type SubmitEvent } from 'react';
import { useOSActions, type ProfileUpdateInput } from '@/components/OSProvider';
import {
  formatDateShort,
  formatHeightFeetInches,
  formatLiters,
  getClientTimeZone,
  isValidTimeZone,
} from '@/lib/format';
import type { OSPayload, Profile } from '@/types/os';
import {
  BLOCK_TITLE,
  BTN_PRIMARY,
  BTN_QUIET,
  CARD_DESC,
  CARD_FOOTER,
  CARD_TITLE,
  FOCUS,
  FeedbackLine,
  Field,
  INPUT,
  INPUT_NUM,
  LABEL,
  MONO,
  SECTION_CARD,
  type Feedback,
} from '@/features/settings/settingsShared';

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

export function WeighInCard({ data }: { data: OSPayload }) {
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

export function ProfileCard({ data }: { data: OSPayload }) {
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
