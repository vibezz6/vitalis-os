'use client';

import { useMemo, useState, type ClipboardEvent, type FormEvent } from 'react';
import { Check, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { useOSActions, useOSData } from '@/components/OSProvider';
import { FOCUS_CLASS, INPUT_CLASS, PRIMARY_PILL_CLASS } from '@/components/ui/tokens';
import type { VaultItem, VaultKind, VaultStatus } from '@/types/os';

function isHttpUrl(value: string | null | undefined): value is string {
  return Boolean(value && (value.startsWith('http://') || value.startsWith('https://')));
}

function normalizeUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (isHttpUrl(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}([/:?#].*)?$/i.test(trimmed)) return `https://${trimmed}`;
  return null;
}

function domainLabel(url: string | null | undefined): string | null {
  if (!isHttpUrl(url)) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function SavedLinksPanel() {
  const { data } = useOSData();
  const { createVaultItem, setVaultItemStatus, deleteVaultItem } = useOSActions();
  const [filter, setFilter] = useState<'open' | 'done'>('open');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const items = useMemo(() => data?.vaultItems ?? [], [data?.vaultItems]);
  const openItems = useMemo(() => items.filter((item) => item.status !== 'done'), [items]);
  const doneItems = useMemo(() => items.filter((item) => item.status === 'done'), [items]);
  const visible = filter === 'open' ? openItems : doneItems;

  function onPasteTitle(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData('text').trim();
    const normalized = normalizeUrl(pasted);
    if (!normalized || title.trim()) return;
    event.preventDefault();
    setUrl(normalized);
    setTitle(domainLabel(normalized) ?? pasted);
  }

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    const rawTitle = title.trim();
    const rawUrl = url.trim();
    const resolvedUrl = rawUrl ? normalizeUrl(rawUrl) : normalizeUrl(rawTitle);
    const resolvedTitle =
      rawTitle && !normalizeUrl(rawTitle)
        ? rawTitle
        : domainLabel(resolvedUrl) || rawTitle;

    if (!resolvedTitle) {
      setError('Paste a link or enter a title.');
      return;
    }
    if (rawUrl && !resolvedUrl) {
      setError('Enter a valid URL starting with https://');
      return;
    }

    setError(null);
    setTitle('');
    setUrl('');
    setNote('');
    const kind: VaultKind = resolvedUrl?.includes('youtube.com') || resolvedUrl?.includes('youtu.be')
      ? 'video'
      : 'article';
    const result = await createVaultItem({
      title: resolvedTitle,
      url: resolvedUrl,
      kind,
      notes: note.trim() || null,
    });
    if (!result.ok) setError(result.error || 'Could not save link.');
  }

  async function toggleDone(item: VaultItem) {
    const nextStatus: VaultStatus = item.status === 'done' ? 'queued' : 'done';
    await setVaultItemStatus(item.id, nextStatus);
  }

  return (
    <section aria-label="Saved Links" className="mx-auto flex w-full max-w-[680px] flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-headline text-[20px] leading-6 text-on-surface">Saved Links</h2>
          <p className="mt-0.5 font-body text-[13px] text-on-surface-muted">
            Articles, videos, books, and study references to revisit later.
          </p>
        </div>

        <div className="inline-flex rounded-full border border-outline-subtle bg-surface-container-low p-0.5">
          <button
            type="button"
            aria-pressed={filter === 'open'}
            onClick={() => setFilter('open')}
            className={`min-h-9 rounded-full px-3 font-body text-[12px] transition-colors ${FOCUS_CLASS} ${
              filter === 'open'
                ? 'bg-surface-container-high text-on-surface'
                : 'text-on-surface-muted hover:text-on-surface'
            }`}
          >
            To read ({openItems.length})
          </button>
          <button
            type="button"
            aria-pressed={filter === 'done'}
            onClick={() => setFilter('done')}
            className={`min-h-9 rounded-full px-3 font-body text-[12px] transition-colors ${FOCUS_CLASS} ${
              filter === 'done'
                ? 'bg-surface-container-high text-on-surface'
                : 'text-on-surface-muted hover:text-on-surface'
            }`}
          >
            Done ({doneItems.length})
          </button>
        </div>
      </div>

      <form
        onSubmit={(e) => void handleAdd(e)}
        className="flex flex-col gap-2.5 rounded-2xl border border-outline-subtle bg-surface p-4"
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={title}
            onPaste={onPasteTitle}
            onChange={(e) => {
              setTitle(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Title or paste any link…"
            maxLength={180}
            className={`${INPUT_CLASS} flex-1`}
          />
          <input
            type="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (error) setError(null);
            }}
            placeholder="https://… (optional)"
            className={`${INPUT_CLASS} sm:w-56`}
          />
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Why you saved it (optional)"
            maxLength={400}
            className={`${INPUT_CLASS} flex-1`}
          />
          <button type="submit" className={`${PRIMARY_PILL_CLASS} shrink-0 gap-1.5`}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Save
          </button>
        </div>
        {error ? (
          <p role="alert" className="font-body text-[12px] text-recovery-amber">
            {error}
          </p>
        ) : null}
      </form>

      {visible.length === 0 ? (
        <div className="rounded-2xl border border-outline-subtle bg-surface/60 px-5 py-8 text-center">
          <p className="font-body text-[14px] text-on-surface-muted">
            {filter === 'open'
              ? 'Nothing waiting to read. Paste a link or book title above anytime.'
              : 'No finished links yet.'}
          </p>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-outline-subtle rounded-2xl border border-outline-subtle bg-surface">
          {visible.map((item) => {
            const domain = domainLabel(item.url);
            return (
              <li
                key={item.id}
                className="flex items-start justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-surface-container-low/50"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <button
                    type="button"
                    aria-label={item.status === 'done' ? `Mark ${item.title} unread` : `Mark ${item.title} done`}
                    onClick={() => void toggleDone(item)}
                    className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${FOCUS_CLASS} ${
                      item.status === 'done'
                        ? 'border-on-surface bg-on-surface text-background'
                        : 'border-outline text-transparent hover:border-on-surface'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      {isHttpUrl(item.url) ? (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`inline-flex items-center gap-1 font-body text-[14px] font-medium text-on-surface hover:underline ${FOCUS_CLASS}`}
                        >
                          <span className="truncate">{item.title}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 text-on-surface-muted" aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="font-body text-[14px] font-medium text-on-surface">
                          {item.title}
                        </span>
                      )}
                      {domain ? (
                        <span className="font-mono text-[11px] text-on-surface-muted">{domain}</span>
                      ) : null}
                    </div>
                    {item.notes ? (
                      <p className="mt-1 font-body text-[13px] leading-5 text-on-surface-muted">
                        {item.notes}
                      </p>
                    ) : null}
                  </div>
                </div>

                <button
                  type="button"
                  aria-label={`Delete ${item.title}`}
                  onClick={() => void deleteVaultItem(item.id)}
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface-muted hover:bg-surface-container-high hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
