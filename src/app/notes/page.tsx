'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { HudShell } from '@/components/HudShell';
import { useVitalis } from '@/components/VitalisProvider';
import type { MoodCorrelation, PersonalNote } from '@/types/vitalis';

const MOODS = ['Locked In', 'Energized', 'Calm', 'Focused', 'Tired', 'Stressed', 'Grateful'] as const;
type Mood = (typeof MOODS)[number];
type StudioMode = 'write' | 'preview';
type PaneMode = 'compose' | 'read';

interface NoteDraft {
  title: string;
  content: string;
  mood: Mood | null;
  energyLevel: number;
  tags: string;
  pinned: boolean;
}

interface NoteTemplate {
  id: string;
  label: string;
  title: string;
  content: string;
  mood: Mood;
  tags: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
}

function readSpeechTranscript(result: SpeechRecognitionResultLike): string {
  const alternatives = result as SpeechRecognitionResultLike &
    ArrayLike<SpeechRecognitionAlternativeLike>;
  return alternatives[0]?.transcript ?? '';
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionLike;
}

const EMPTY_DRAFT: NoteDraft = {
  title: '',
  content: '',
  mood: null,
  energyLevel: 3,
  tags: '',
  pinned: false,
};

const NOTE_TEMPLATES: NoteTemplate[] = [
  {
    id: 'daily-check-in',
    label: 'Daily Check-In',
    title: 'Daily Check-In',
    mood: 'Focused',
    tags: 'check-in, mindset',
    content: `# Daily Check-In

## Body
- [ ] Hydration on track
- [ ] Sleep felt restorative
- [ ] Training or mobility done

## Mind
> What is the dominant signal today?

## One win
- `,
  },
  {
    id: 'post-workout',
    label: 'Post-Workout Debrief',
    title: 'Post-Workout Debrief',
    mood: 'Locked In',
    tags: 'training, debrief',
    content: `# Post-Workout Debrief

## Session
- Exercise focus:
- Best set:
- Heart-rate recovery feel:

## Notes
> Where did form or breathing slip?

## Next session
- [ ] Repeat the same loads
- [ ] Chase a PR
- `,
  },
  {
    id: 'idea-spark',
    label: 'Idea Spark',
    title: 'Idea Spark',
    mood: 'Energized',
    tags: 'idea, capture',
    content: `# Idea Spark

## The spark
> Capture it before it fades.

## Why it matters
- 

## Next action
- [ ] Write the first concrete step
- `,
  },
  {
    id: 'self-reflection',
    label: 'Self-Reflection',
    title: 'Self-Reflection',
    mood: 'Calm',
    tags: 'reflection, growth',
    content: `# Self-Reflection

## What went well
- 

## What felt heavy
> Name it without judgment.

## What I will carry forward
- [ ] One adjustment for tomorrow
- `,
  },
  {
    id: 'goal-milestone',
    label: 'Goal Milestone',
    title: 'Goal Milestone',
    mood: 'Grateful',
    tags: 'goal, milestone',
    content: `# Goal Milestone

## Milestone
- Goal:
- Evidence:

## How it felt
> Tie the win to the work that produced it.

## Next horizon
- [ ] Define the next measurable target
- `,
  },
];

function parseTags(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(',')
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0)
        .slice(0, 10),
    ),
  );
}

function isMood(value: string | null): value is Mood {
  return value != null && (MOODS as readonly string[]).includes(value);
}

function excerpt(content: string): string {
  const compact = content.replace(/[#>*`\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  if (compact.length <= 120) return compact;
  return `${compact.slice(0, 117)}…`;
}

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const speechWindow = window as Window & {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let tokenIndex = 0;
  let match = pattern.exec(text);

  while (match) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${tokenIndex}`} className="font-semibold text-white">
          {token.slice(2, -2)}
        </strong>,
      );
    } else {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${tokenIndex}`}
          className="rounded bg-white/10 px-1 py-0.5 font-mono text-[12px] text-cyan-100"
        >
          {token.slice(1, -1)}
        </code>,
      );
    }
    lastIndex = match.index + token.length;
    tokenIndex += 1;
    match = pattern.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function MarkdownPreview({ source }: { source: string }) {
  const lines = source.split('\n');
  const blocks: ReactNode[] = [];
  let listItems: ReactNode[] = [];
  let listIndex = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`list-${listIndex}`} className="my-2 list-disc space-y-1 pl-5 text-sm leading-7 text-slate-200">
        {listItems}
      </ul>,
    );
    listItems = [];
    listIndex += 1;
  };

  lines.forEach((line, index) => {
    const checkbox = line.match(/^- \[([ xX])\]\s?(.*)$/);
    const bullet = line.match(/^- (.*)$/);
    const headingTwo = line.match(/^##\s+(.*)$/);
    const headingOne = line.match(/^#\s+(.*)$/);
    const quote = line.match(/^>\s?(.*)$/);

    if (checkbox) {
      const checked = checkbox[1].toLowerCase() === 'x';
      listItems.push(
        <li key={`check-${index}`} className="list-none -ml-5 flex items-start gap-2">
          <input
            type="checkbox"
            checked={checked}
            readOnly
            className="mt-1.5 h-4 w-4 rounded border-white/20 bg-black/40"
            aria-label={checked ? 'Completed task' : 'Open task'}
          />
          <span>{renderInline(checkbox[2], `check-${index}`)}</span>
        </li>,
      );
      return;
    }

    if (bullet) {
      listItems.push(<li key={`bullet-${index}`}>{renderInline(bullet[1], `bullet-${index}`)}</li>);
      return;
    }

    flushList();

    if (headingOne) {
      blocks.push(
        <h2 key={`h1-${index}`} className="mt-4 text-2xl font-semibold tracking-tight text-white">
          {renderInline(headingOne[1], `h1-${index}`)}
        </h2>,
      );
      return;
    }
    if (headingTwo) {
      blocks.push(
        <h3 key={`h2-${index}`} className="mt-3 text-lg font-semibold text-amber-100">
          {renderInline(headingTwo[1], `h2-${index}`)}
        </h3>,
      );
      return;
    }
    if (quote) {
      blocks.push(
        <blockquote
          key={`quote-${index}`}
          className="my-2 border-l-2 border-amber-200/50 pl-3 text-sm italic leading-7 text-slate-300"
        >
          {renderInline(quote[1], `quote-${index}`)}
        </blockquote>,
      );
      return;
    }
    if (line.trim() === '') {
      blocks.push(<div key={`gap-${index}`} className="h-3" />);
      return;
    }
    blocks.push(
      <p key={`p-${index}`} className="text-sm leading-7 text-slate-200">
        {renderInline(line, `p-${index}`)}
      </p>,
    );
  });

  flushList();

  if (source.trim() === '') {
    return <p className="text-sm text-slate-500">Preview will appear here as you write.</p>;
  }

  return <div className="space-y-1">{blocks}</div>;
}

function NotesSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <p className="sr-only">Loading MalexOS Mind Vault</p>
      <div className="h-28 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
      <div className="grid gap-4 lg:grid-cols-[minmax(280px,0.9fr)_minmax(0,1.2fr)]">
        <div className="h-[640px] animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
        <div className="h-[640px] animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
      </div>
    </div>
  );
}

function CorrelationCard({ item }: { item: MoodCorrelation }) {
  return (
    <article className="min-w-[220px] rounded-2xl border border-white/10 bg-black/25 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium text-white">{item.mood}</h3>
        <span className="font-mono text-[11px] text-slate-400">{item.noteCount} notes</span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-xl bg-emerald-400/10 px-2 py-1.5">
          <dt className="text-emerald-200/70">Recovery</dt>
          <dd className="font-mono text-sm text-emerald-100">
            {item.avgRecovery != null ? `${item.avgRecovery}%` : '—'}
          </dd>
        </div>
        <div className="rounded-xl bg-indigo-400/10 px-2 py-1.5">
          <dt className="text-indigo-200/70">Sleep</dt>
          <dd className="font-mono text-sm text-indigo-100">
            {item.avgSleep != null ? `${item.avgSleep}%` : '—'}
          </dd>
        </div>
        <div className="rounded-xl bg-cyan-400/10 px-2 py-1.5">
          <dt className="text-cyan-200/70">Hydration</dt>
          <dd className="font-mono text-sm text-cyan-100">
            {item.avgHydrationMl != null ? `${item.avgHydrationMl} ml` : '—'}
          </dd>
        </div>
        <div className="rounded-xl bg-amber-300/10 px-2 py-1.5">
          <dt className="text-amber-100/70">Energy</dt>
          <dd className="font-mono text-sm text-amber-50">
            {item.avgEnergy != null ? `${item.avgEnergy}/5` : '—'}
          </dd>
        </div>
      </dl>
    </article>
  );
}

export default function NotesPage() {
  const { data, loading, error, refresh } = useVitalis();
  const [query, setQuery] = useState('');
  const [moodFilter, setMoodFilter] = useState<Mood | 'all'>('all');
  const [tagFilter, setTagFilter] = useState<string | 'all'>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [draft, setDraft] = useState<NoteDraft>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [paneMode, setPaneMode] = useState<PaneMode>('compose');
  const [studioMode, setStudioMode] = useState<StudioMode>('write');
  const [saving, setSaving] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dictating, setDictating] = useState(false);
  const [interimSpeech, setInterimSpeech] = useState('');

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const saveRef = useRef<() => Promise<void>>(async () => undefined);

  const allTags = useMemo(() => {
    const tags = new Set<string>();
    for (const note of data?.notes ?? []) {
      for (const tag of note.tags) tags.add(tag);
    }
    return Array.from(tags).sort((a, b) => a.localeCompare(b));
  }, [data?.notes]);

  const filteredNotes = useMemo(() => {
    const notes = data?.notes ?? [];
    const needle = query.trim().toLowerCase();
    return notes.filter((note) => {
      if (pinnedOnly && !note.pinned) return false;
      if (moodFilter !== 'all' && note.mood !== moodFilter) return false;
      if (tagFilter !== 'all' && !note.tags.includes(tagFilter)) return false;
      if (!needle) return true;
      const haystack = `${note.title} ${note.content} ${note.tags.join(' ')}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [data?.notes, moodFilter, pinnedOnly, query, tagFilter]);

  const selectedNote = data?.notes.find((note) => note.id === selectedId) ?? null;

  function stopDictation() {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setDictating(false);
    setInterimSpeech('');
  }

  function startDictation() {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setFormMessage('Voice dictation needs Chrome or Edge with Speech Recognition enabled.');
      return;
    }
    if (dictating) {
      stopDictation();
      return;
    }

    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognition.onresult = (event) => {
      let finalChunk = '';
      let interimChunk = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const transcript = readSpeechTranscript(result);
        if (result.isFinal) finalChunk += transcript;
        else interimChunk += transcript;
      }
      if (finalChunk.trim()) {
        setDraft((current) => ({
          ...current,
          content: current.content.trim()
            ? `${current.content.trim()} ${finalChunk.trim()}`
            : finalChunk.trim(),
        }));
      }
      setInterimSpeech(interimChunk.trim());
    };
    recognition.onerror = () => {
      setDictating(false);
      setInterimSpeech('');
      setFormMessage('Voice dictation stopped. Check microphone permission and try again.');
    };
    recognition.onend = () => {
      setDictating(false);
      setInterimSpeech('');
      recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    recognition.start();
    setDictating(true);
    setFormMessage(null);
    setPaneMode('compose');
    setStudioMode('write');
  }

  function startNewNote() {
    stopDictation();
    setEditingId(null);
    setSelectedId(null);
    setDraft(EMPTY_DRAFT);
    setPaneMode('compose');
    setStudioMode('write');
    setFormMessage(null);
  }

  function openNote(note: PersonalNote) {
    stopDictation();
    setSelectedId(note.id);
    setPaneMode('read');
    setConfirmDeleteId(null);
    setFormMessage(null);
  }

  function startEdit(note: PersonalNote) {
    stopDictation();
    setEditingId(note.id);
    setSelectedId(note.id);
    setDraft({
      title: note.title,
      content: note.content,
      mood: isMood(note.mood) ? note.mood : null,
      energyLevel: note.energy_level ?? 3,
      tags: note.tags.join(', '),
      pinned: note.pinned,
    });
    setPaneMode('compose');
    setStudioMode('write');
    setFormMessage(null);
  }

  function applyTemplate(template: NoteTemplate) {
    setDraft((current) => ({
      ...current,
      title: current.title.trim() ? current.title : template.title,
      content: current.content.trim() ? `${current.content.trim()}\n\n${template.content}` : template.content,
      mood: current.mood ?? template.mood,
      tags: current.tags.trim() ? current.tags : template.tags,
    }));
    setPaneMode('compose');
    setStudioMode('write');
  }

  async function saveNote() {
    if (!data) return;
    const title = draft.title.trim();
    const content = draft.content.trim();
    if (!title || !content) {
      setFormMessage('Title and entry are required.');
      return;
    }
    setSaving(true);
    setFormMessage(null);
    try {
      const payload = {
        title,
        content,
        mood: draft.mood,
        energy_level: draft.energyLevel,
        tags: parseTags(draft.tags),
        pinned: draft.pinned,
        recovery_snapshot: data.todayMetrics?.recovery_score ?? null,
        sleep_snapshot: data.todayMetrics?.sleep_performance ?? null,
        hydration_snapshot_ml: data.hydration.todayMl,
      };

      const res = await fetch('/api/notes', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingId ? { id: editingId, ...payload } : payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || 'Unable to save note');
      }
      const saved = (await res.json().catch(() => null)) as { note?: PersonalNote } | null;
      stopDictation();
      setEditingId(null);
      setDraft(EMPTY_DRAFT);
      setPaneMode(saved?.note ? 'read' : 'compose');
      setSelectedId(saved?.note?.id ?? null);
      setFormMessage(editingId ? 'Note updated with a fresh biometric stamp.' : 'Note saved to the Mind Vault.');
      await refresh();
    } catch (err) {
      setFormMessage(err instanceof Error ? err.message : 'Unable to save note');
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await saveNote();
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void saveNote();
    }
  }

  async function togglePin(note: PersonalNote) {
    setBusyId(note.id);
    try {
      const res = await fetch('/api/notes', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: note.id, pinned: !note.pinned }),
      });
      if (!res.ok) {
        throw new Error('Unable to update pin');
      }
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function deleteNote(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/notes?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) {
        throw new Error('Unable to delete note');
      }
      if (editingId === id || selectedId === id) startNewNote();
      setConfirmDeleteId(null);
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  useEffect(() => {
    saveRef.current = saveNote;
  });

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  return (
    <HudShell>
      <div className="text-slate-100">
        {loading ? (
          <NotesSkeleton />
        ) : error && !data ? (
          <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-6" role="alert">
            <h1 className="text-lg font-semibold">Mind Vault unavailable</h1>
            <p className="mt-2 text-sm text-rose-100/80">{error}</p>
          </div>
        ) : !data ? (
          <p className="text-sm text-slate-400">Sign in to open the Mind Vault.</p>
        ) : (
          <div className="space-y-5">
            <header>
              <p className="font-mono text-[11px] uppercase tracking-[0.28em] text-amber-200/80">
                MalexOS // Mind Vault
              </p>
              <h1 className="mt-1 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                Biometric Markdown Studio
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
                Dictate, write, and stamp every note with recovery, sleep, and hydration. Mood
                correlations build automatically as the vault fills.
              </p>
            </header>

            <section aria-label="Biometric mindset correlations">
              <div className="mb-3 flex items-end justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-white">Mindset × Biology</h2>
                  <p className="mt-1 text-sm text-slate-400">
                    Average WHOOP recovery, sleep, hydration, and energy for each logged mood.
                  </p>
                </div>
              </div>
              {data.moodCorrelations.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-amber-200/25 bg-amber-200/5 px-4 py-6">
                  <p className="font-medium text-amber-50">Insights unlock as you log notes.</p>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
                    Tag a mood on each entry. MalexOS will automatically correlate Locked In, Tired,
                    Grateful, and the rest of your moods with recovery %, sleep %, water intake, and
                    energy so you can see which mindsets travel with your best biology.
                  </p>
                </div>
              ) : (
                <div className="flex gap-3 overflow-x-auto pb-1">
                  {data.moodCorrelations.map((item) => (
                    <CorrelationCard key={item.mood} item={item} />
                  ))}
                </div>
              )}
            </section>

            <div className="grid items-start gap-4 lg:grid-cols-[minmax(280px,0.92fr)_minmax(0,1.2fr)]">
              <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4" aria-label="Note list">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold text-white">Vault Index</h2>
                  <button
                    type="button"
                    onClick={startNewNote}
                    className="h-10 rounded-full bg-amber-200 px-4 text-sm font-semibold text-slate-950 hover:bg-amber-100"
                  >
                    New note
                  </button>
                </div>

                <search className="mt-4">
                  <label htmlFor="note-search" className="mb-1 block text-xs text-slate-400">
                    Search notes
                  </label>
                  <input
                    id="note-search"
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Title, content, or tag"
                    className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-amber-200/40"
                  />
                </search>

                <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter by mood">
                  <button
                    type="button"
                    aria-pressed={moodFilter === 'all'}
                    onClick={() => setMoodFilter('all')}
                    className={`rounded-full px-3 py-1.5 text-xs ${
                      moodFilter === 'all'
                        ? 'bg-amber-200 text-slate-950'
                        : 'border border-white/10 text-slate-300 hover:border-amber-200/40'
                    }`}
                  >
                    All moods
                  </button>
                  {MOODS.map((mood) => (
                    <button
                      key={mood}
                      type="button"
                      aria-pressed={moodFilter === mood}
                      onClick={() => setMoodFilter(mood)}
                      className={`rounded-full px-3 py-1.5 text-xs ${
                        moodFilter === mood
                          ? 'bg-amber-200 text-slate-950'
                          : 'border border-white/10 text-slate-300 hover:border-amber-200/40'
                      }`}
                    >
                      {mood}
                    </button>
                  ))}
                </div>

                {allTags.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter by tag">
                    <button
                      type="button"
                      aria-pressed={tagFilter === 'all'}
                      onClick={() => setTagFilter('all')}
                      className={`rounded-full px-3 py-1.5 text-xs ${
                        tagFilter === 'all'
                          ? 'bg-cyan-300 text-slate-950'
                          : 'border border-white/10 text-slate-300 hover:border-cyan-300/40'
                      }`}
                    >
                      All tags
                    </button>
                    {allTags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={tagFilter === tag}
                        onClick={() => setTagFilter(tag)}
                        className={`rounded-full px-3 py-1.5 text-xs ${
                          tagFilter === tag
                            ? 'bg-cyan-300 text-slate-950'
                            : 'border border-white/10 text-slate-300 hover:border-cyan-300/40'
                        }`}
                      >
                        #{tag}
                      </button>
                    ))}
                  </div>
                ) : null}

                <label className="mt-3 flex items-center gap-2 text-sm text-slate-300">
                  <input
                    type="checkbox"
                    checked={pinnedOnly}
                    onChange={(event) => setPinnedOnly(event.target.checked)}
                    className="h-4 w-4 rounded border-white/20 bg-black/40"
                  />
                  Pinned only
                </label>

                <p className="mt-4 text-xs text-slate-500">
                  {filteredNotes.length} note{filteredNotes.length === 1 ? '' : 's'}
                </p>
                <ul className="mt-3 max-h-[720px] space-y-2 overflow-y-auto pr-1">
                  {filteredNotes.length === 0 ? (
                    <li className="rounded-2xl border border-dashed border-white/10 px-4 py-10 text-center text-sm text-slate-500">
                      No notes match this filter. Open a template and write the next signal.
                    </li>
                  ) : (
                    filteredNotes.map((note) => {
                      const active = selectedId === note.id;
                      return (
                        <li key={note.id}>
                          <button
                            type="button"
                            onClick={() => openNote(note)}
                            className={`w-full rounded-2xl border p-3 text-left ${
                              active
                                ? 'border-amber-200/40 bg-amber-200/10'
                                : 'border-white/10 bg-black/20 hover:border-white/20'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="font-medium text-white">{note.title}</h3>
                              {note.pinned ? (
                                <span className="rounded-full bg-amber-200/15 px-2 py-0.5 text-[10px] uppercase tracking-[0.16em] text-amber-100">
                                  Pin
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-400">
                              {excerpt(note.content) || 'Empty note'}
                            </p>
                            <p className="mt-2 text-[11px] text-slate-500">
                              {new Date(note.updated_at).toLocaleString()}
                            </p>
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              {note.mood ? (
                                <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">
                                  {note.mood}
                                </span>
                              ) : null}
                              <span className="flex gap-0.5" aria-label={`Energy ${note.energy_level ?? 0} of 5`}>
                                {[1, 2, 3, 4, 5].map((level) => (
                                  <span
                                    key={level}
                                    className={`h-1.5 w-1.5 rounded-full ${
                                      (note.energy_level ?? 0) >= level ? 'bg-amber-200' : 'bg-white/15'
                                    }`}
                                  />
                                ))}
                              </span>
                              {note.recovery_snapshot != null ? (
                                <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-[11px] text-emerald-200">
                                  Rec {Math.round(note.recovery_snapshot)}%
                                </span>
                              ) : null}
                              {note.sleep_snapshot != null ? (
                                <span className="rounded-full bg-indigo-400/10 px-2 py-0.5 text-[11px] text-indigo-200">
                                  Sleep {Math.round(note.sleep_snapshot)}%
                                </span>
                              ) : null}
                              {note.hydration_snapshot_ml != null ? (
                                <span className="rounded-full bg-cyan-400/10 px-2 py-0.5 text-[11px] text-cyan-200">
                                  {note.hydration_snapshot_ml} ml
                                </span>
                              ) : null}
                            </div>
                          </button>
                        </li>
                      );
                    })
                  )}
                </ul>
              </section>

              <section
                className="rounded-2xl border border-white/10 bg-white/[0.035] p-4"
                aria-label="Markdown studio"
              >
                {paneMode === 'read' && selectedNote ? (
                  <div>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-2xl font-semibold text-white">{selectedNote.title}</h2>
                          {selectedNote.pinned ? (
                            <span className="rounded-full bg-amber-200/15 px-2 py-0.5 text-[10px] uppercase tracking-[0.16em] text-amber-100">
                              Pinned
                            </span>
                          ) : null}
                          {selectedNote.mood ? (
                            <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">
                              {selectedNote.mood}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                          {new Date(selectedNote.updated_at).toLocaleString()}
                          {selectedNote.energy_level != null ? ` · Energy ${selectedNote.energy_level}/5` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busyId === selectedNote.id}
                          onClick={() => void togglePin(selectedNote)}
                          className="h-9 rounded-lg border border-white/10 px-3 text-xs text-slate-200 hover:bg-white/5"
                        >
                          {selectedNote.pinned ? 'Unpin' : 'Pin'}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(selectedNote)}
                          className="h-9 rounded-lg border border-white/10 px-3 text-xs text-slate-200 hover:bg-white/5"
                        >
                          Edit
                        </button>
                        {confirmDeleteId === selectedNote.id ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === selectedNote.id}
                              onClick={() => void deleteNote(selectedNote.id)}
                              className="h-9 rounded-lg bg-rose-500 px-3 text-xs font-semibold text-white"
                            >
                              Confirm delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="h-9 rounded-lg border border-white/10 px-3 text-xs text-slate-300"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(selectedNote.id)}
                            className="h-9 rounded-lg border border-rose-400/20 px-3 text-xs text-rose-200 hover:bg-rose-500/10"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-4 rounded-2xl border border-white/10 bg-black/25 p-4">
                      <MarkdownPreview source={selectedNote.content} />
                    </div>

                    {selectedNote.tags.length > 0 ? (
                      <ul className="mt-3 flex flex-wrap gap-1.5">
                        {selectedNote.tags.map((tag) => (
                          <li key={tag} className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-slate-400">
                            #{tag}
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {selectedNote.recovery_snapshot != null ? (
                        <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-[11px] text-emerald-200">
                          Recovery {Math.round(selectedNote.recovery_snapshot)}%
                        </span>
                      ) : null}
                      {selectedNote.sleep_snapshot != null ? (
                        <span className="rounded-full bg-indigo-400/10 px-2 py-0.5 text-[11px] text-indigo-200">
                          Sleep {Math.round(selectedNote.sleep_snapshot)}%
                        </span>
                      ) : null}
                      {selectedNote.hydration_snapshot_ml != null ? (
                        <span className="rounded-full bg-cyan-400/10 px-2 py-0.5 text-[11px] text-cyan-200">
                          Hydration {selectedNote.hydration_snapshot_ml} ml
                        </span>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <h2 className="text-lg font-semibold text-white">
                        {editingId ? 'Edit note' : 'New note'}
                      </h2>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setStudioMode('write')}
                          className={`h-9 rounded-full px-3 text-xs ${
                            studioMode === 'write'
                              ? 'bg-amber-200 text-slate-950'
                              : 'border border-white/10 text-slate-300'
                          }`}
                        >
                          Write
                        </button>
                        <button
                          type="button"
                          onClick={() => setStudioMode('preview')}
                          className={`h-9 rounded-full px-3 text-xs ${
                            studioMode === 'preview'
                              ? 'bg-amber-200 text-slate-950'
                              : 'border border-white/10 text-slate-300'
                          }`}
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={startDictation}
                          className={`h-9 rounded-full px-3 text-xs font-semibold ${
                            dictating
                              ? 'vitalis-pulse bg-rose-400 text-slate-950'
                              : 'border border-rose-300/30 text-rose-100 hover:bg-rose-500/10'
                          }`}
                        >
                          {dictating ? 'Listening… tap to stop' : 'Voice dictation'}
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Note templates">
                      {NOTE_TEMPLATES.map((template) => (
                        <button
                          key={template.id}
                          type="button"
                          onClick={() => applyTemplate(template)}
                          className="h-9 shrink-0 rounded-full border border-white/10 px-3 text-xs text-slate-200 hover:border-amber-200/40"
                        >
                          {template.label}
                        </button>
                      ))}
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2" aria-label="Live biometric stamp">
                      <span className="rounded-full bg-emerald-400/10 px-2.5 py-1 text-[11px] text-emerald-200">
                        Recovery {data.todayMetrics?.recovery_score ?? '—'}%
                      </span>
                      <span className="rounded-full bg-indigo-400/10 px-2.5 py-1 text-[11px] text-indigo-200">
                        Sleep {data.todayMetrics?.sleep_performance ?? '—'}%
                      </span>
                      <span className="rounded-full bg-cyan-400/10 px-2.5 py-1 text-[11px] text-cyan-200">
                        Water {data.hydration.todayMl} ml
                      </span>
                    </div>

                    {dictating ? (
                      <p className="mt-3 rounded-xl border border-rose-300/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-50" role="status">
                        Recording{interimSpeech ? ` · ${interimSpeech}` : ' · speak now'}
                      </p>
                    ) : null}

                    <form
                      className="mt-4 space-y-4"
                      onSubmit={(event) => void handleSubmit(event)}
                      onKeyDown={handleComposerKeyDown}
                    >
                      <div>
                        <label htmlFor="note-title" className="mb-1 block text-xs text-slate-400">
                          Title
                        </label>
                        <input
                          id="note-title"
                          required
                          maxLength={160}
                          value={draft.title}
                          onChange={(event) =>
                            setDraft((current) => ({ ...current, title: event.target.value }))
                          }
                          className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-amber-200/40"
                        />
                      </div>

                      {studioMode === 'write' ? (
                        <div>
                          <label htmlFor="note-content" className="mb-1 block text-xs text-slate-400">
                            Markdown entry
                          </label>
                          <textarea
                            id="note-content"
                            required
                            maxLength={10000}
                            rows={14}
                            value={draft.content}
                            onChange={(event) =>
                              setDraft((current) => ({ ...current, content: event.target.value }))
                            }
                            className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm leading-6 text-white outline-none focus:ring-2 focus:ring-amber-200/40"
                          />
                        </div>
                      ) : (
                        <div className="min-h-[280px] rounded-xl border border-white/10 bg-black/25 p-4">
                          <MarkdownPreview source={draft.content} />
                        </div>
                      )}

                      <fieldset>
                        <legend className="mb-2 text-xs text-slate-400">Mood</legend>
                        <div className="flex flex-wrap gap-2">
                          {MOODS.map((mood) => {
                            const active = draft.mood === mood;
                            return (
                              <button
                                key={mood}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  setDraft((current) => ({ ...current, mood: active ? null : mood }))
                                }
                                className={`rounded-full px-3 py-1.5 text-xs ${
                                  active
                                    ? 'bg-amber-200 text-slate-950'
                                    : 'border border-white/10 text-slate-300 hover:border-amber-200/40'
                                }`}
                              >
                                {mood}
                              </button>
                            );
                          })}
                        </div>
                      </fieldset>

                      <fieldset>
                        <legend className="mb-2 text-xs text-slate-400">Energy level</legend>
                        <div className="flex flex-wrap gap-2">
                          {[1, 2, 3, 4, 5].map((level) => (
                            <label
                              key={level}
                              className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border text-sm ${
                                draft.energyLevel === level
                                  ? 'border-amber-200 bg-amber-200 text-slate-950'
                                  : 'border-white/10 text-slate-300'
                              }`}
                            >
                              <input
                                type="radio"
                                name="energy-level"
                                value={level}
                                checked={draft.energyLevel === level}
                                onChange={() => setDraft((current) => ({ ...current, energyLevel: level }))}
                                className="sr-only"
                              />
                              {level}
                            </label>
                          ))}
                        </div>
                      </fieldset>

                      <div>
                        <label htmlFor="note-tags" className="mb-1 block text-xs text-slate-400">
                          Tags (comma-separated)
                        </label>
                        <input
                          id="note-tags"
                          value={draft.tags}
                          onChange={(event) =>
                            setDraft((current) => ({ ...current, tags: event.target.value }))
                          }
                          placeholder="sleep, training, focus"
                          className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-amber-200/40"
                        />
                      </div>

                      <label className="flex items-center gap-2 text-sm text-slate-300">
                        <input
                          type="checkbox"
                          checked={draft.pinned}
                          onChange={(event) =>
                            setDraft((current) => ({ ...current, pinned: event.target.checked }))
                          }
                          className="h-4 w-4 rounded border-white/20 bg-black/40"
                        />
                        Pin this note
                      </label>

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="submit"
                          disabled={saving}
                          className="h-11 rounded-full bg-amber-200 px-5 text-sm font-semibold text-slate-950 hover:bg-amber-100 disabled:opacity-50"
                        >
                          {saving ? 'Saving…' : editingId ? 'Update note' : 'Save note'}
                        </button>
                        <p className="text-xs text-slate-500">Cmd/Ctrl + Enter to save</p>
                      </div>
                      {formMessage ? (
                        <p className="text-sm text-slate-400" role="status">
                          {formMessage}
                        </p>
                      ) : null}
                    </form>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </HudShell>
  );
}
