'use client';

import { FormEvent, useMemo, useState } from 'react';
import { HudShell } from '@/components/HudShell';
import { useVitalis } from '@/components/VitalisProvider';
import type { PersonalNote } from '@/types/vitalis';

const MOODS = ['Locked In', 'Energized', 'Calm', 'Focused', 'Tired', 'Stressed', 'Grateful'] as const;
type Mood = (typeof MOODS)[number];

interface NoteDraft {
  title: string;
  content: string;
  mood: Mood | null;
  energyLevel: number;
  tags: string;
  pinned: boolean;
}

const EMPTY_DRAFT: NoteDraft = {
  title: '',
  content: '',
  mood: null,
  energyLevel: 3,
  tags: '',
  pinned: false,
};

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

function NotesSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <p className="sr-only">Loading notes vault</p>
      <div className="h-16 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
      <div className="h-80 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
      <div className="h-40 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]" />
    </div>
  );
}

export default function NotesPage() {
  const { data, loading, error, refresh } = useVitalis();
  const [query, setQuery] = useState('');
  const [moodFilter, setMoodFilter] = useState<Mood | 'all'>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [draft, setDraft] = useState<NoteDraft>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const filteredNotes = useMemo(() => {
    const notes = data?.notes ?? [];
    const needle = query.trim().toLowerCase();
    return notes.filter((note) => {
      if (pinnedOnly && !note.pinned) return false;
      if (moodFilter !== 'all' && note.mood !== moodFilter) return false;
      if (!needle) return true;
      const haystack = `${note.title} ${note.content} ${note.tags.join(' ')}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [data?.notes, moodFilter, pinnedOnly, query]);

  function startEdit(note: PersonalNote) {
    setEditingId(note.id);
    setDraft({
      title: note.title,
      content: note.content,
      mood: isMood(note.mood) ? note.mood : null,
      energyLevel: note.energy_level ?? 3,
      tags: note.tags.join(', '),
      pinned: note.pinned,
    });
    setFormMessage(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function resetComposer() {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data) return;
    setSaving(true);
    setFormMessage(null);
    try {
      const payload = {
        title: draft.title.trim(),
        content: draft.content.trim(),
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
      resetComposer();
      setFormMessage(editingId ? 'Note updated with a fresh biometric stamp.' : 'Note saved to the vault.');
      await refresh();
    } catch (err) {
      setFormMessage(err instanceof Error ? err.message : 'Unable to save note');
    } finally {
      setSaving(false);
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
      if (editingId === id) resetComposer();
      setConfirmDeleteId(null);
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <HudShell>
      <div className="text-slate-100">
          {loading ? (
            <NotesSkeleton />
          ) : error && !data ? (
            <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-6" role="alert">
              <h1 className="text-lg font-semibold">Notes vault unavailable</h1>
              <p className="mt-2 text-sm text-rose-100/80">{error}</p>
            </div>
          ) : !data ? (
            <p className="text-sm text-slate-400">Sign in to open the self-log vault.</p>
          ) : (
            <div className="space-y-5">
              <header>
                <p className="font-mono text-[11px] uppercase tracking-[0.28em] text-amber-200/80">
                  Vitalis // Self-Log
                </p>
                <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                  Notes Vault
                </h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
                  Capture mindset beside the biology. Every entry is stamped with recovery, sleep, and
                  hydration so patterns stay visible.
                </p>
              </header>

              <search className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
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
                <label className="mt-3 flex items-center gap-2 text-sm text-slate-300">
                  <input
                    type="checkbox"
                    checked={pinnedOnly}
                    onChange={(event) => setPinnedOnly(event.target.checked)}
                    className="h-4 w-4 rounded border-white/20 bg-black/40"
                  />
                  Pinned only
                </label>
              </search>

              <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold text-white">
                    {editingId ? 'Edit note' : 'New note'}
                  </h2>
                  {editingId ? (
                    <button
                      type="button"
                      onClick={resetComposer}
                      className="text-sm text-slate-400 hover:text-white"
                    >
                      Cancel edit
                    </button>
                  ) : null}
                </div>

                <div className="mt-3 flex flex-wrap gap-2" aria-label="Live biometric stamp">
                  <span className="rounded-full bg-emerald-400/10 px-2.5 py-1 text-[11px] text-emerald-200">
                    Recovery {data.todayMetrics?.recovery_score ?? '—'}%
                  </span>
                  <span className="rounded-full bg-indigo-400/10 px-2.5 py-1 text-[11px] text-indigo-200">
                    Sleep {data.todayMetrics?.sleep_performance ?? '—'}%
                  </span>
                  <span className="rounded-full bg-cyan-400/10 px-2.5 py-1 text-[11px] text-cyan-200">
                    Hydration {data.hydration.todayMl} ml
                  </span>
                </div>

                <form className="mt-4 space-y-4" onSubmit={(event) => void handleSubmit(event)}>
                  <div>
                    <label htmlFor="note-title" className="mb-1 block text-xs text-slate-400">
                      Title
                    </label>
                    <input
                      id="note-title"
                      required
                      maxLength={160}
                      value={draft.title}
                      onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))}
                      className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-amber-200/40"
                    />
                  </div>
                  <div>
                    <label htmlFor="note-content" className="mb-1 block text-xs text-slate-400">
                      Entry
                    </label>
                    <textarea
                      id="note-content"
                      required
                      maxLength={10000}
                      rows={7}
                      value={draft.content}
                      onChange={(event) => setDraft((current) => ({ ...current, content: event.target.value }))}
                      className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm leading-6 text-white outline-none focus:ring-2 focus:ring-amber-200/40"
                    />
                  </div>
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
                      onChange={(event) => setDraft((current) => ({ ...current, tags: event.target.value }))}
                      placeholder="sleep, training, focus"
                      className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:ring-2 focus:ring-amber-200/40"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-sm text-slate-300">
                    <input
                      type="checkbox"
                      checked={draft.pinned}
                      onChange={(event) => setDraft((current) => ({ ...current, pinned: event.target.checked }))}
                      className="h-4 w-4 rounded border-white/20 bg-black/40"
                    />
                    Pin this note
                  </label>
                  <button
                    type="submit"
                    disabled={saving}
                    className="h-11 rounded-full bg-amber-200 px-5 text-sm font-semibold text-slate-950 hover:bg-amber-100 disabled:opacity-50"
                  >
                    {saving ? 'Saving…' : editingId ? 'Update note' : 'Save note'}
                  </button>
                  {formMessage ? (
                    <p className="text-sm text-slate-400" role="status">
                      {formMessage}
                    </p>
                  ) : null}
                </form>
              </section>

              <section aria-label="Saved notes">
                <p className="mb-3 text-sm text-slate-400">
                  {filteredNotes.length} note{filteredNotes.length === 1 ? '' : 's'}
                </p>
                <ul className="space-y-3">
                  {filteredNotes.length === 0 ? (
                    <li className="rounded-2xl border border-dashed border-white/10 px-4 py-10 text-center text-sm text-slate-500">
                      No notes match this filter. Write the next signal above.
                    </li>
                  ) : (
                    filteredNotes.map((note) => (
                      <li key={note.id} className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-lg font-semibold text-white">{note.title}</h3>
                              {note.pinned ? (
                                <span className="rounded-full bg-amber-200/15 px-2 py-0.5 text-[10px] uppercase tracking-[0.16em] text-amber-100">
                                  Pinned
                                </span>
                              ) : null}
                              {note.mood ? (
                                <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">
                                  {note.mood}
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-1 text-xs text-slate-500">
                              {new Date(note.updated_at).toLocaleString()}
                              {note.energy_level != null ? ` · Energy ${note.energy_level}/5` : ''}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busyId === note.id}
                              onClick={() => void togglePin(note)}
                              className="h-9 rounded-lg border border-white/10 px-3 text-xs text-slate-200 hover:bg-white/5"
                            >
                              {note.pinned ? 'Unpin' : 'Pin'}
                            </button>
                            <button
                              type="button"
                              onClick={() => startEdit(note)}
                              className="h-9 rounded-lg border border-white/10 px-3 text-xs text-slate-200 hover:bg-white/5"
                            >
                              Edit
                            </button>
                            {confirmDeleteId === note.id ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busyId === note.id}
                                  onClick={() => void deleteNote(note.id)}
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
                                onClick={() => setConfirmDeleteId(note.id)}
                                className="h-9 rounded-lg border border-rose-400/20 px-3 text-xs text-rose-200 hover:bg-rose-500/10"
                              >
                                Delete
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-slate-300">{note.content}</p>
                        {note.tags.length > 0 ? (
                          <ul className="mt-3 flex flex-wrap gap-1.5">
                            {note.tags.map((tag) => (
                              <li
                                key={tag}
                                className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-slate-400"
                              >
                                #{tag}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {note.recovery_snapshot != null ? (
                            <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-[11px] text-emerald-200">
                              Recovery {Math.round(note.recovery_snapshot)}%
                            </span>
                          ) : null}
                          {note.sleep_snapshot != null ? (
                            <span className="rounded-full bg-indigo-400/10 px-2 py-0.5 text-[11px] text-indigo-200">
                              Sleep {Math.round(note.sleep_snapshot)}%
                            </span>
                          ) : null}
                          {note.hydration_snapshot_ml != null ? (
                            <span className="rounded-full bg-cyan-400/10 px-2 py-0.5 text-[11px] text-cyan-200">
                              Hydration {note.hydration_snapshot_ml} ml
                            </span>
                          ) : null}
                        </div>
                      </li>
                    ))
                  )}
                </ul>
              </section>
            </div>
          )}
      </div>
    </HudShell>
  );
}
