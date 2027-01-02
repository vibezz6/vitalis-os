'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { BookmarkPlus, Check, CheckSquare, ChevronLeft, ChevronRight, Copy, ExternalLink, Trash2, X } from 'lucide-react';
import { useOSActions } from '@/components/OSProvider';
import { FOCUS_CLASS } from '@/components/ui/tokens';
import { formatDateLong } from '@/lib/format';
import type { DesktopSnapItem } from '@/types/os';

interface SnapLightboxProps {
  snaps: DesktopSnapItem[];
  activeId: string | null;
  timezone: string;
  onSelectId: (id: string | null) => void;
  onUpdated: (snap: DesktopSnapItem) => void;
  onDeleted: (id: string) => void;
}

function formatSnapClock(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

export function SnapLightbox({
  snaps,
  activeId,
  timezone,
  onSelectId,
  onUpdated,
  onDeleted,
}: SnapLightboxProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const normalizedActiveId = activeId?.toLowerCase() ?? null;
  const activeIndex = normalizedActiveId
    ? snaps.findIndex((s) => s.id.toLowerCase() === normalizedActiveId)
    : -1;
  const activeSnap = activeIndex >= 0 ? snaps[activeIndex] : null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (activeSnap) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [activeSnap]);

  // Safari fallback for light-dismiss when native `closedby="any"` is unavailable.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof HTMLDialogElement === 'undefined') return;
    if ('closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  useEffect(() => {
    if (!activeSnap) return;
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowLeft' && activeIndex > 0) {
        e.preventDefault();
        onSelectId(snaps[activeIndex - 1]?.id ?? null);
      } else if (e.key === 'ArrowRight' && activeIndex >= 0 && activeIndex < snaps.length - 1) {
        e.preventDefault();
        onSelectId(snaps[activeIndex + 1]?.id ?? null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, activeSnap, onSelectId, snaps]);

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onSelectId(null);
      }}
      className="m-auto w-[min(95vw,1120px)] max-h-[92vh] rounded-2xl border border-outline bg-surface p-0 text-on-surface shadow-2xl backdrop:bg-black/80 backdrop:backdrop-blur-xs"
    >
      {activeSnap ? (
        <SnapLightboxBody
          key={activeSnap.id}
          titleId={titleId}
          snaps={snaps}
          activeSnap={activeSnap}
          activeIndex={activeIndex}
          timezone={timezone}
          onSelectId={onSelectId}
          onUpdated={onUpdated}
          onDeleted={onDeleted}
        />
      ) : null}
    </dialog>
  );
}

function SnapLightboxBody({
  titleId,
  snaps,
  activeSnap,
  activeIndex,
  timezone,
  onSelectId,
  onUpdated,
  onDeleted,
}: {
  titleId: string;
  snaps: DesktopSnapItem[];
  activeSnap: DesktopSnapItem;
  activeIndex: number;
  timezone: string;
  onSelectId: (id: string | null) => void;
  onUpdated: (snap: DesktopSnapItem) => void;
  onDeleted: (id: string) => void;
}) {
  const [noteDraft, setNoteDraft] = useState(activeSnap.note);
  const [savingNote, setSavingNote] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [copiedOcr, setCopiedOcr] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { createTask, createVaultItem } = useOSActions();
  const [selectedOcrText, setSelectedOcrText] = useState<string>('');
  const [ocrActionFeedback, setOcrActionFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function captureLiveTextSelection() {
    const sel = typeof window !== "undefined" ? window.getSelection()?.toString().trim() ?? "" : "";
    if (sel.length >= 2) {
      setSelectedOcrText(sel.slice(0, 400));
    }
  }

  async function promoteOcrToTask() {
    const text = (selectedOcrText || activeSnap.ocrExcerpt || "").trim();
    if (!text) return;
    const title = text.split("\n")[0].trim().slice(0, 180);
    const res = await createTask({ title, scheduled_date: activeSnap.dayDate, is_priority: false });
    if (res.ok) {
      setOcrActionFeedback("Added to Tasks");
      window.setTimeout(() => setOcrActionFeedback(null), 1800);
    }
  }

  async function promoteOcrToVault() {
    const text = (selectedOcrText || activeSnap.ocrExcerpt || "").trim();
    if (!text) return;
    const title = text.split("\n")[0].trim().slice(0, 140) || `${activeSnap.sourceApp} snap`;
    const res = await createVaultItem({
      title,
      url: activeSnap.domain ? `https://${activeSnap.domain}` : null,
      kind: "reference",
      notes: text.slice(0, 2000),
    });
    if (res.ok) {
      setOcrActionFeedback("Saved to Vault");
      window.setTimeout(() => setOcrActionFeedback(null), 1800);
    }
  }

  async function saveCaption() {
    if (savingNote) return;
    const trimmed = noteDraft.trim();
    if (trimmed === activeSnap.note) return;
    setSavingNote(true);
    setError(null);
    try {
      const res = await fetch(`/api/desktop/snaps/${activeSnap.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: trimmed }),
      });
      const json = (await res.json().catch(() => null)) as
        | { ok?: boolean; snap?: DesktopSnapItem; error?: string }
        | null;
      if (!res.ok || !json?.snap) {
        throw new Error(json?.error || 'Could not save caption.');
      }
      onUpdated(json.snap);
      setSavedFlag(true);
      window.setTimeout(() => setSavedFlag(false), 1800);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save caption.');
    } finally {
      setSavingNote(false);
    }
  }

  async function handleDelete() {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/desktop/snaps/${activeSnap.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(json?.error || 'Could not delete screenshot.');
      }
      const nextId =
        snaps[activeIndex + 1]?.id ?? (activeIndex > 0 ? snaps[activeIndex - 1]?.id : null) ?? null;
      onDeleted(activeSnap.id);
      onSelectId(nextId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete screenshot.');
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  async function copyOcrText() {
    if (!activeSnap.ocrExcerpt) return;
    try {
      await navigator.clipboard.writeText(activeSnap.ocrExcerpt);
      setCopiedOcr(true);
      window.setTimeout(() => setCopiedOcr(false), 1600);
    } catch {
      setError('Clipboard unavailable.');
    }
  }

  return (
    <div className="flex max-h-[92vh] flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-outline-subtle px-5 py-3.5">
        <div className="min-w-0">
          <h1 id={titleId} className="truncate font-headline text-[17px] leading-6 text-on-surface">
            {activeSnap.sourceApp}
            {activeSnap.domain ? ` · ${activeSnap.domain}` : ''}
          </h1>
          <p className="mt-0.5 font-mono text-[11px] tabular-nums text-on-surface-muted">
            {formatDateLong(activeSnap.dayDate)} · {formatSnapClock(activeSnap.capturedAt, timezone)}
            {activeSnap.width > 0 && activeSnap.height > 0
              ? ` · ${activeSnap.width}×${activeSnap.height}`
              : ''}
            {snaps.length > 1 ? ` · ${activeIndex + 1}/${snaps.length}` : ''}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {snaps.length > 1 ? (
            <>
              <button
                type="button"
                aria-label="Previous screenshot"
                disabled={activeIndex <= 0}
                onClick={() => onSelectId(snaps[activeIndex - 1]?.id ?? null)}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low text-on-surface-variant hover:border-outline hover:text-on-surface disabled:opacity-30 ${FOCUS_CLASS}`}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Next screenshot"
                disabled={activeIndex >= snaps.length - 1}
                onClick={() => onSelectId(snaps[activeIndex + 1]?.id ?? null)}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low text-on-surface-variant hover:border-outline hover:text-on-surface disabled:opacity-30 ${FOCUS_CLASS}`}
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          ) : null}

          {activeSnap.domain ? (
            <a
              href={`https://${activeSnap.domain}`}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${activeSnap.domain}`}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low text-on-surface-variant hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          ) : null}

          <form method="dialog">
            <button
              type="submit"
              autoFocus
              aria-label="Close screenshot viewer"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low text-on-surface-variant hover:border-outline hover:bg-surface-container-high hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>
        </div>
      </header>

      <div className="flex flex-1 flex-col overflow-auto lg:flex-row">
        <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-surface-container-lowest/90 p-4 sm:p-6">
          <div className="relative inline-block max-w-full" onMouseUp={captureLiveTextSelection}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={activeSnap.imageUrl}
              alt={activeSnap.note || `Screenshot from ${activeSnap.sourceApp}`}
              className="max-h-[66vh] w-auto max-w-full rounded-xl border border-outline-subtle object-contain select-none"
            />
            {activeSnap.ocrBoxes && activeSnap.ocrBoxes.length > 0 ? (
              <div className="absolute inset-0 overflow-hidden rounded-xl" aria-label="Selectable OCR text overlay">
                {activeSnap.ocrBoxes.map((box, idx) => (
                  <span
                    key={idx}
                    style={{
                      left: `${box.x * 100}%`,
                      top: `${box.y * 100}%`,
                      width: `${box.w * 100}%`,
                      height: `${box.h * 100}%`,
                    }}
                    className="absolute overflow-hidden whitespace-nowrap text-transparent select-text selection:bg-sky-400/35"
                  >
                    {box.t}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          {selectedOcrText ? (
            <div className="flex flex-wrap items-center gap-2 rounded-full border border-outline bg-surface px-3 py-1.5 text-xs">
              <span className="max-w-[240px] truncate font-mono text-[11px] text-on-surface-variant">
                “{selectedOcrText}”
              </span>
              <button
                type="button"
                onClick={() => void promoteOcrToTask()}
                className={`inline-flex items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low px-2.5 py-0.5 text-[11px] text-on-surface hover:border-outline ${FOCUS_CLASS}`}
              >
                <CheckSquare className="h-3 w-3" aria-hidden="true" />
                Task
              </button>
              <button
                type="button"
                onClick={() => void promoteOcrToVault()}
                className={`inline-flex items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low px-2.5 py-0.5 text-[11px] text-on-surface hover:border-outline ${FOCUS_CLASS}`}
              >
                <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
                Vault
              </button>
            </div>
          ) : null}
        </div>

        <aside className="flex w-full shrink-0 flex-col gap-4 border-t border-outline-subtle bg-surface p-5 lg:w-[320px] lg:border-t-0 lg:border-l">
          <div className="flex flex-col gap-2">
            <label
              htmlFor={`${titleId}-caption`}
              className="font-mono text-[11px] uppercase tracking-[0.06em] text-on-surface-muted"
            >
              Caption / Note
            </label>
            <textarea
              id={`${titleId}-caption`}
              rows={3}
              value={noteDraft}
              maxLength={2000}
              onChange={(e) => setNoteDraft(e.target.value)}
              onBlur={() => void saveCaption()}
              placeholder="Add context about what you were working on…"
              className={`w-full resize-none rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-2 font-body text-[13px] leading-5 text-on-surface placeholder:text-on-surface-muted ${FOCUS_CLASS}`}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-on-surface-muted">
                {savingNote ? 'Saving…' : savedFlag ? 'Saved' : activeSnap.destination}
              </span>
              <button
                type="button"
                disabled={savingNote || noteDraft.trim() === activeSnap.note}
                onClick={() => void saveCaption()}
                className={`inline-flex min-h-8 items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low px-3 font-body text-[12px] text-on-surface transition-colors hover:border-outline disabled:opacity-40 ${FOCUS_CLASS}`}
              >
                {savedFlag ? <Check className="h-3.5 w-3.5 text-recovery-green" aria-hidden="true" /> : null}
                Save note
              </button>
            </div>
          </div>

          {activeSnap.ocrExcerpt ? (
            <div className="flex flex-col gap-2 border-t border-outline-subtle pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-on-surface-muted">
                  Detected OCR Text
                </span>
                <button
                  type="button"
                  onClick={() => void copyOcrText()}
                  className={`inline-flex min-h-7 items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low px-2.5 font-mono text-[11px] text-on-surface-variant hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  {copiedOcr ? (
                    <Check className="h-3 w-3 text-recovery-green" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                  {copiedOcr ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p
                onMouseUp={captureLiveTextSelection}
                className="max-h-40 overflow-auto rounded-xl border border-outline-subtle bg-surface-container-low/70 p-3 font-mono text-[11px] leading-5 text-on-surface-variant whitespace-pre-wrap select-text"
              >
                {activeSnap.ocrExcerpt}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void promoteOcrToTask()}
                  className={`inline-flex min-h-7 items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low px-2.5 font-mono text-[11px] text-on-surface-variant hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  <CheckSquare className="h-3 w-3" aria-hidden="true" />
                  → Task
                </button>
                <button
                  type="button"
                  onClick={() => void promoteOcrToVault()}
                  className={`inline-flex min-h-7 items-center gap-1 rounded-full border border-outline-subtle bg-surface-container-low px-2.5 font-mono text-[11px] text-on-surface-variant hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
                  → Vault
                </button>
                {ocrActionFeedback ? (
                  <span className="font-mono text-[11px] text-recovery-green">{ocrActionFeedback}</span>
                ) : null}
              </div>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="font-body text-[12px] text-recovery-amber">
              {error}
            </p>
          ) : null}

          <div className="mt-auto flex items-center justify-end gap-2 border-t border-outline-subtle pt-3">
            {confirmDelete ? (
              <>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleDelete()}
                  className={`inline-flex min-h-8 items-center gap-1 rounded-full border border-recovery-red/50 bg-recovery-red/15 px-3 font-body text-[12px] text-recovery-red hover:bg-recovery-red/25 ${FOCUS_CLASS}`}
                >
                  {deleting ? 'Deleting…' : 'Confirm delete'}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className={`inline-flex min-h-8 items-center rounded-full border border-outline-subtle px-3 font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border border-outline-subtle px-3 font-body text-[12px] text-on-surface-muted hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete
              </button>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
