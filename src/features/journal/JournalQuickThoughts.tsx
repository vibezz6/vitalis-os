'use client';

import { Fragment, useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { OverflowMenu } from '@/components/ui/OverflowMenu';
import { FOCUS_CLASS } from '@/components/ui/tokens';
import { formatDateShort, formatTime24, splitInlineTags } from '@/lib/format';
import { isImeComposing } from '@/lib/ui/ime';
import type { QuickNoteItem } from '@/types/os';

export type QuickThoughtUndo =
  | { kind: 'delete'; bullet: QuickNoteItem }
  | { kind: 'promote'; bullet: QuickNoteItem; previousMarkdown: string; promotedMarkdown: string };

function ThoughtText({
  text,
  onSelectTag,
}: {
  text: string;
  onSelectTag?: (tag: string) => void;
}) {
  const segments = splitInlineTags(text);
  if (segments.length === 0) return text;
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind !== 'tag') {
          return <Fragment key={index}>{segment.value}</Fragment>;
        }
        if (!onSelectTag) {
          return (
            <span
              key={`${segment.tag}-${index}`}
              className="inline-block rounded-full border border-outline-subtle bg-surface-container-low px-1.5 py-px font-mono text-[11px] text-on-surface-variant"
            >
              {segment.value}
            </span>
          );
        }
        return (
          <button
            key={`${segment.tag}-${index}`}
            type="button"
            onClick={() => onSelectTag(segment.tag)}
            className={`inline-block rounded-full border border-outline-subtle bg-surface-container-low px-1.5 py-px font-mono text-[11px] text-on-surface-variant hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
          >
            {segment.value}
          </button>
        );
      })}
    </>
  );
}

export function JournalQuickThoughts({
  selectedDate,
  todayDate,
  timezone,
  bullets,
  busy,
  undo,
  sentTaskIds,
  onAdd,
  onSaveEdit,
  onPromote,
  onSendToTask,
  onDelete,
  onUndo,
  onDismissUndo,
  onSelectTag,
}: {
  selectedDate: string;
  todayDate: string;
  timezone: string;
  bullets: QuickNoteItem[];
  busy: string | null;
  undo: QuickThoughtUndo | null;
  sentTaskIds: Record<string, true>;
  onAdd: (text: string) => void;
  onSaveEdit: (bullet: QuickNoteItem, nextText: string) => void;
  onPromote: (bullet: QuickNoteItem) => void;
  onSendToTask: (bullet: QuickNoteItem) => void;
  onDelete: (bullet: QuickNoteItem) => void;
  onUndo: (banner: QuickThoughtUndo) => void;
  onDismissUndo: () => void;
  onSelectTag?: (tag: string) => void;
}) {
  const uid = useId();
  const [draftText, setDraftText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  function submitDraft(event?: FormEvent) {
    event?.preventDefault();
    const cleaned = draftText.trim();
    if (!cleaned) return;
    setDraftText('');
    onAdd(cleaned);
  }

  function handleDraftKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !isImeComposing(e)) {
      e.preventDefault();
      submitDraft();
    }
  }

  return (
    <section
      aria-labelledby={`${uid}-heading`}
      className="flex flex-col gap-3 border-t border-outline-subtle/70 pt-6"
    >
      <div className="flex items-center justify-between gap-2">
        <h3
          id={`${uid}-heading`}
          className="font-mono text-[11px] uppercase tracking-[0.08em] text-on-surface-muted"
        >
          Quick Thoughts{bullets.length > 0 ? ` · ${bullets.length}` : ''}
        </h3>
      </div>

      <form onSubmit={submitDraft} className="flex items-center gap-2">
        <label htmlFor={`${uid}-input`} className="sr-only">
          Add quick thought
        </label>
        <input
          id={`${uid}-input`}
          type="text"
          maxLength={600}
          autoComplete="off"
          enterKeyHint="send"
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          onKeyDown={handleDraftKeyDown}
          placeholder={
            selectedDate === todayDate
              ? 'Drop a quick thought…'
              : `Add a quick thought for ${formatDateShort(selectedDate)}…`
          }
          className={`min-h-10 min-w-0 flex-1 rounded-xl border border-outline-subtle bg-surface-container-low/70 px-3.5 py-2 font-body text-[14px] text-on-surface placeholder:text-on-surface-muted focus:border-outline ${FOCUS_CLASS}`}
        />
        {draftText.trim() ? (
          <button
            type="submit"
            className={`inline-flex min-h-10 items-center justify-center rounded-full bg-primary px-4 font-body text-[12px] font-medium text-on-primary transition-opacity hover:opacity-90 ${FOCUS_CLASS}`}
          >
            Add
          </button>
        ) : null}
      </form>

      {bullets.length > 0 ? (
        <ul className="flex flex-col divide-y divide-outline-subtle/60">
          {bullets.map((b) => {
            const disabled = busy !== null || Boolean(b.pending);
            return (
              <li
                key={b.id}
                className="group flex min-h-10 items-baseline gap-3 py-2"
              >
                <time
                  dateTime={b.created_at}
                  className="w-11 shrink-0 font-mono text-[11px] tabular-nums text-on-surface-muted"
                >
                  {formatTime24(b.created_at, timezone)}
                </time>

                {editingId === b.id ? (
                  <form
                    className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const cleaned = editingText.trim();
                      if (cleaned && cleaned !== b.text) onSaveEdit(b, cleaned);
                      setEditingId(null);
                    }}
                  >
                    <input
                      type="text"
                      autoFocus
                      maxLength={600}
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      className={`min-h-9 min-w-0 flex-1 rounded-lg border border-outline bg-surface px-3 py-1 font-body text-[14px] text-on-surface ${FOCUS_CLASS}`}
                    />
                    <button
                      type="submit"
                      disabled={busy !== null}
                      className={`rounded-full bg-surface-container-high px-3 py-1 font-body text-[12px] text-on-surface ${FOCUS_CLASS}`}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className={`rounded-full px-2 py-1 font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <div
                      className={`min-w-0 flex-1 break-words font-body text-[14px] leading-6 ${
                        b.pending ? 'text-on-surface-muted' : 'text-on-surface-variant'
                      }`}
                    >
                      <ThoughtText text={b.text} onSelectTag={onSelectTag} />
                    </div>
                    <OverflowMenu
                      triggerLabel={`Actions for thought: ${b.text}`}
                      items={[
                        {
                          id: 'edit',
                          label: 'Edit',
                          disabled,
                          onSelect: () => {
                            setEditingId(b.id);
                            setEditingText(b.text);
                          },
                        },
                        {
                          id: 'promote',
                          label: 'Move into entry',
                          disabled,
                          onSelect: () => onPromote(b),
                        },
                        {
                          id: 'task',
                          label: sentTaskIds[b.id] ? 'Sent to Priorities' : 'Make task',
                          disabled: disabled || Boolean(sentTaskIds[b.id]),
                          onSelect: () => onSendToTask(b),
                        },
                        {
                          id: 'delete',
                          label: 'Delete',
                          disabled,
                          tone: 'quiet',
                          onSelect: () => onDelete(b),
                        },
                      ]}
                    />
                  </>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}

      {undo ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-outline-subtle bg-surface-container-low px-3.5 py-2 font-body text-[13px] text-on-surface-variant"
        >
          <span>
            {undo.kind === 'promote' ? 'Moved into entry' : 'Thought removed'} ·{' '}
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => onUndo(undo)}
              className={`font-medium text-on-surface underline underline-offset-2 ${FOCUS_CLASS}`}
            >
              Undo
            </button>
          </span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={onDismissUndo}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-full text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
          >
            ×
          </button>
        </div>
      ) : null}
    </section>
  );
}
