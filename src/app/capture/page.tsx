'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useId, useMemo, useState, type FormEvent } from 'react';
import { AppShell } from '@/components/AppShell';
import { useOSActions, useOSData } from '@/components/OSProvider';
import type { VaultKind } from '@/types/os';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT_CLASS = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-low px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline disabled:opacity-60 sm:text-[14px] ${FOCUS_CLASS}`;
const PRIMARY_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;
const SECONDARY_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-4 text-[13px] font-medium text-on-surface transition-colors duration-100 hover:border-outline hover:bg-surface-container ${FOCUS_CLASS}`;
const CHIP_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border px-3.5 font-body text-[13px] transition-colors duration-100 ${FOCUS_CLASS}`;

const VAULT_KINDS: Array<{ id: VaultKind; label: string }> = [
  { id: 'article', label: 'Article' },
  { id: 'video', label: 'Video' },
  { id: 'book', label: 'Book' },
  { id: 'tool', label: 'Tool' },
  { id: 'reference', label: 'Reference' },
];

const KIND_VALUES = new Set<VaultKind>(VAULT_KINDS.map((kind) => kind.id));
const HTTP_URL_RE = /https?:\/\/[^\s<>"']+/i;

function guardImeEnter(event: { key: string; nativeEvent: { isComposing: boolean; keyCode: number }; preventDefault: () => void }) {
  if (event.key !== 'Enter') return;
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
    event.preventDefault();
  }
}

function asVaultKind(value: string | null): VaultKind {
  const normalized = (value ?? '').trim().toLowerCase();
  return KIND_VALUES.has(normalized as VaultKind) ? (normalized as VaultKind) : 'article';
}

function hostnameTitle(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function parseHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return trimmed;
  } catch {
    return null;
  }
}

function extractHttpUrl(text: string): { url: string; rest: string } | null {
  const match = HTTP_URL_RE.exec(text);
  if (!match || match.index == null) return null;
  const raw = match[0].replace(/[),.;!?]+$/g, '');
  const url = parseHttpUrl(raw);
  if (!url) return null;
  const rest = `${text.slice(0, match.index)}${text.slice(match.index + match[0].length)}`
    .replace(/\s+/g, ' ')
    .trim();
  return { url, rest };
}

function seedFromParams(params: { get: (name: string) => string | null }): {
  title: string;
  url: string;
  notes: string;
  kind: VaultKind;
} {
  let url = parseHttpUrl(params.get('url') ?? '') ?? '';
  let notes = (params.get('notes') ?? '').trim();
  let title = (params.get('title') ?? '').trim();
  const kind = asVaultKind(params.get('kind'));

  if (!url && notes) {
    const extracted = extractHttpUrl(notes);
    if (extracted) {
      url = extracted.url;
      notes = extracted.rest;
    }
  }

  if (url && !title) {
    title = hostnameTitle(url);
  }

  return { title, url, notes, kind };
}

function CaptureFallback() {
  return (
    <p role="status" className="py-16 text-center font-body text-sm text-on-surface-muted">
      Loading capture…
    </p>
  );
}

function CaptureRoute() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const seedKey = searchParams.toString();
  return <CaptureForm key={seedKey} searchParams={searchParams} onClipAnother={() => router.replace('/capture')} />;
}

function CaptureForm({
  searchParams,
  onClipAnother,
}: {
  searchParams: { get: (name: string) => string | null; toString: () => string };
  onClipAnother: () => void;
}) {
  const { data } = useOSData();
  const { createVaultItem } = useOSActions();
  const seed = useMemo(() => seedFromParams(searchParams), [searchParams]);
  const titleId = useId();
  const urlId = useId();
  const notesId = useId();
  const horizonId = useId();

  const [title, setTitle] = useState(seed.title);
  const [url, setUrl] = useState(seed.url);
  const [notes, setNotes] = useState(seed.notes);
  const [kind, setKind] = useState<VaultKind>(seed.kind);
  const [goalId, setGoalId] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeGoals = data?.goals.filter((goal) => goal.status === 'active') ?? [];
  const canSave = Boolean(data && title.trim() && !saving);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data) return;
    const nextTitle = title.trim();
    if (!nextTitle) {
      setError('Enter a title.');
      return;
    }
    const nextUrl = url.trim();
    if (nextUrl && !parseHttpUrl(nextUrl)) {
      setError('URL must start with http:// or https://');
      return;
    }

    setSaving(true);
    setError(null);
    const result = await createVaultItem({
      title: nextTitle,
      url: nextUrl || null,
      kind,
      notes: notes.trim() || null,
      goal_id: goalId || null,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.error || 'Could not save this item. Try again.');
      return;
    }
    setSaved(true);
  }

  function handleClipAnother() {
    setTitle('');
    setUrl('');
    setNotes('');
    setKind('article');
    setGoalId('');
    setSaving(false);
    setSaved(false);
    setError(null);
    onClipAnother();
  }

  if (saved) {
    return (
      <section className="mx-auto mt-6 w-full max-w-lg rounded-2xl border border-outline-subtle bg-surface p-6">
        <p className="font-headline text-[20px] text-on-surface">Saved to Saved Links</p>
        <p className="mt-2 font-body text-[14px] text-on-surface-variant">
          The link is saved in your Journal under Saved Links.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Link href="/journal?tab=saved" className={PRIMARY_PILL_CLASS}>
            Open Saved Links →
          </Link>
          <Link href="/" className={SECONDARY_PILL_CLASS}>
            Go Home
          </Link>
          <button type="button" onClick={handleClipAnother} className={SECONDARY_PILL_CLASS}>
            Clip another
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto mt-6 w-full max-w-lg rounded-2xl border border-outline-subtle bg-surface p-6">
      <p className="font-mono text-[11px] text-on-surface-muted">Web clipper</p>
      <h1 className="mt-1 font-headline text-[28px] leading-[34px] text-on-surface">Save a link</h1>
      <p className="mt-1.5 font-body text-[14px] text-on-surface-variant">
        Capture a link, title, and a short note. Shared pages land here automatically.
      </p>

      <form onSubmit={(event) => void handleSubmit(event)} className="mt-5 flex flex-col gap-3.5">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={titleId} className="font-body text-[12px] text-on-surface-variant">
            Title
          </label>
          <input
            id={titleId}
            type="text"
            required
            maxLength={200}
            autoComplete="off"
            placeholder="Title"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              if (error) setError(null);
            }}
            onKeyDown={guardImeEnter}
            className={INPUT_CLASS}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={urlId} className="font-body text-[12px] text-on-surface-variant">
            URL
          </label>
          <input
            id={urlId}
            type="url"
            maxLength={2000}
            autoComplete="off"
            placeholder="https://..."
            value={url}
            onChange={(event) => {
              const next = event.target.value;
              setUrl(next);
              if (!title.trim()) {
                const parsed = parseHttpUrl(next);
                if (parsed) setTitle(hostnameTitle(parsed));
              }
              if (error) setError(null);
            }}
            onKeyDown={guardImeEnter}
            className={INPUT_CLASS}
          />
        </div>

        <fieldset className="flex flex-col gap-1.5">
          <legend className="font-body text-[12px] text-on-surface-variant">Kind</legend>
          <div className="flex flex-wrap items-center gap-1.5">
            {VAULT_KINDS.map((item) => {
              const selected = kind === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setKind(item.id)}
                  className={`${CHIP_CLASS} ${
                    selected
                      ? 'border-outline bg-surface-container text-on-surface'
                      : 'border-outline-subtle bg-surface text-on-surface-variant hover:border-outline hover:text-on-surface'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        {activeGoals.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={horizonId} className="font-body text-[12px] text-on-surface-variant">
              Horizon
            </label>
            <select
              id={horizonId}
              value={goalId}
              onChange={(event) => setGoalId(event.target.value)}
              className={`${INPUT_CLASS} appearance-none`}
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

        <div className="flex flex-col gap-1.5">
          <label htmlFor={notesId} className="font-body text-[12px] text-on-surface-variant">
            Notes
          </label>
          <input
            id={notesId}
            type="text"
            maxLength={280}
            autoComplete="off"
            placeholder="Optional one-line note"
            value={notes}
            onChange={(event) => {
              setNotes(event.target.value);
              if (error) setError(null);
            }}
            onKeyDown={guardImeEnter}
            className={INPUT_CLASS}
          />
        </div>

        {error ? (
          <p role="alert" className="font-body text-[12px] text-on-surface-variant">
            {error}
          </p>
        ) : null}

        {!data ? (
          <p role="status" className="font-body text-[12px] text-on-surface-muted">
            Loading saved links…
          </p>
        ) : null}

        <button type="submit" disabled={!canSave} className={`${PRIMARY_PILL_CLASS} w-full sm:w-auto`}>
          {saving ? 'Saving…' : 'Save link'}
        </button>
      </form>
    </section>
  );
}

export default function CapturePage() {
  return (
    <AppShell>
      <Suspense fallback={<CaptureFallback />}>
        <CaptureRoute />
      </Suspense>
    </AppShell>
  );
}
