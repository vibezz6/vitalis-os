'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useOS } from '@/components/OSProvider';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const QUIET_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low px-3 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:border-outline hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;

type SaveStatus = 'Saved' | 'Saving…' | 'Unsaved';

type PromoteKind = 'task' | 'journal' | 'vault';

interface PromoteTarget {
  text: string;
  start: number;
  end: number;
  wholeLine: boolean;
}

interface PromoteNotice {
  message: string;
  previousBody: string;
}

const URL_PATTERN = /https?:\/\/[^\s]+/i;

function firstNonEmptyLine(body: string): PromoteTarget | null {
  const lines = body.split('\n');
  let offset = 0;
  for (const line of lines) {
    if (line.trim().length > 0) {
      return {
        text: line.trim(),
        start: offset,
        end: offset + line.length,
        wholeLine: true,
      };
    }
    offset += line.length + 1;
  }
  return null;
}

function stripPromoted(body: string, target: PromoteTarget): string {
  let from = target.start;
  let to = target.end;
  if (target.wholeLine) {
    if (body[to] === '\n') to += 1;
    else if (from > 0 && body[from - 1] === '\n') from -= 1;
  }
  return `${body.slice(0, from)}${body.slice(to)}`;
}

function hostnameFromUrl(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function vaultPayloadFromText(text: string): { title: string; url: string | null; kind: 'article' | 'reference' } {
  const match = text.match(URL_PATTERN);
  if (!match || match.index == null) {
    return { title: text.slice(0, 200), url: null, kind: 'reference' };
  }
  const rawUrl = match[0].replace(/[),.;!?]+$/, '');
  const before = text.slice(0, match.index).trim();
  const after = text.slice(match.index + match[0].length).trim();
  const cleanTitle = `${before} ${after}`.replace(/\s+/g, ' ').trim();
  const title = (cleanTitle || hostnameFromUrl(rawUrl) || rawUrl).slice(0, 200);
  return { title, url: rawUrl.slice(0, 2000), kind: 'article' };
}

export function ScratchpadPanel() {
  const { data, saveScratchpad, createTask, appendQuickBullet, createVaultItem } = useOS();
  const serverBody = data?.scratchpad?.body ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>('Saved');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<PromoteNotice | null>(null);
  const [promoting, setPromoting] = useState(false);
  const [saveConfirm, setSaveConfirm] = useState(false);
  const body = draft ?? serverBody;
  const bodyRef = useRef(body);
  const savedRef = useRef(serverBody);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const saveScratchpadRef = useRef(saveScratchpad);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);

  useEffect(() => {
    bodyRef.current = body;
    saveScratchpadRef.current = saveScratchpad;
    if (!dirtyRef.current) savedRef.current = serverBody;
  }, [body, saveScratchpad, serverBody]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(120, el.scrollHeight)}px`;
  }, [body]);

  useEffect(() => {
    async function persist(nextBody: string) {
      if (nextBody === savedRef.current) {
        dirtyRef.current = false;
        setStatus('Saved');
        setDraft(null);
        return;
      }
      setStatus('Saving…');
      setError(null);
      const result = await saveScratchpadRef.current(nextBody);
      if (!result.ok) {
        dirtyRef.current = true;
        setStatus('Unsaved');
        setError(result.error || 'Could not save scratchpad.');
        return;
      }
      savedRef.current = result.scratchpad?.body ?? nextBody;
      if (bodyRef.current === nextBody) {
        dirtyRef.current = false;
        setStatus('Saved');
        setDraft(null);
      }
    }

    function flush() {
      if (timerRef.current != null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (!dirtyRef.current) return;
      void persist(bodyRef.current);
    }

    const onPageHide = () => flush();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      flush();
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(id);
  }, [notice]);

  useEffect(() => {
    if (!saveConfirm) return;
    const id = window.setTimeout(() => setSaveConfirm(false), 2500);
    return () => window.clearTimeout(id);
  }, [saveConfirm]);

  function scheduleSave() {
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      const nextBody = bodyRef.current;
      if (nextBody === savedRef.current) {
        dirtyRef.current = false;
        setStatus('Saved');
        setDraft(null);
        return;
      }
      setStatus('Saving…');
      setError(null);
      void saveScratchpadRef.current(nextBody).then((result) => {
        if (!result.ok) {
          dirtyRef.current = true;
          setStatus('Unsaved');
          setError(result.error || 'Could not save scratchpad.');
          return;
        }
        savedRef.current = result.scratchpad?.body ?? nextBody;
        if (bodyRef.current === nextBody) {
          dirtyRef.current = false;
          setStatus('Saved');
          setDraft(null);
        }
      });
    }, 900);
  }

  function applyBody(next: string) {
    setDraft(next);
    bodyRef.current = next;
    dirtyRef.current = next !== savedRef.current;
    setStatus(dirtyRef.current ? 'Unsaved' : 'Saved');
    if (dirtyRef.current) scheduleSave();
    else if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function flush() {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return;
    const nextBody = bodyRef.current;
    if (nextBody === savedRef.current) {
      dirtyRef.current = false;
      setStatus('Saved');
      setDraft(null);
      return;
    }
    setStatus('Saving…');
    setError(null);
    void saveScratchpad(nextBody).then((result) => {
      if (!result.ok) {
        dirtyRef.current = true;
        setStatus('Unsaved');
        setError(result.error || 'Could not save scratchpad.');
        return;
      }
      savedRef.current = result.scratchpad?.body ?? nextBody;
      if (bodyRef.current === nextBody) {
        dirtyRef.current = false;
        setStatus('Saved');
        setDraft(null);
      }
    });
  }

  async function flushNow() {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const nextBody = bodyRef.current;
    if (nextBody === savedRef.current) {
      dirtyRef.current = false;
      setStatus('Saved');
      setDraft(null);
      setSaveConfirm(true);
      return;
    }
    setStatus('Saving…');
    setError(null);
    const result = await saveScratchpad(nextBody);
    if (!result.ok) {
      dirtyRef.current = true;
      setStatus('Unsaved');
      setError(result.error || 'Could not save scratchpad.');
      return;
    }
    savedRef.current = result.scratchpad?.body ?? nextBody;
    if (bodyRef.current === nextBody) {
      dirtyRef.current = false;
      setStatus('Saved');
      setDraft(null);
    }
    setSaveConfirm(true);
  }

  function onScratchKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return;
    event.preventDefault();
    void flushNow();
  }

  function rememberSelection() {
    const el = textareaRef.current;
    if (!el) return;
    selectionRef.current = { start: el.selectionStart, end: el.selectionEnd };
  }

  function extractPromoteTarget(): PromoteTarget | null {
    const current = bodyRef.current;
    const remembered = selectionRef.current;
    const el = textareaRef.current;
    const start = remembered?.start ?? el?.selectionStart ?? 0;
    const end = remembered?.end ?? el?.selectionEnd ?? 0;
    if (start !== end) {
      const selected = current.slice(Math.min(start, end), Math.max(start, end));
      if (selected.trim().length > 0) {
        return {
          text: selected.trim(),
          start: Math.min(start, end),
          end: Math.max(start, end),
          wholeLine: false,
        };
      }
    }
    return firstNonEmptyLine(current);
  }

  async function persistBodyNow(nextBody: string) {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    applyBody(nextBody);
    if (nextBody === savedRef.current) return;
    setStatus('Saving…');
    const result = await saveScratchpad(nextBody);
    if (!result.ok) {
      dirtyRef.current = true;
      setStatus('Unsaved');
      setError(result.error || 'Could not save scratchpad.');
      return;
    }
    savedRef.current = result.scratchpad?.body ?? nextBody;
    if (bodyRef.current === nextBody) {
      dirtyRef.current = false;
      setStatus('Saved');
      setDraft(null);
    }
  }

  async function promote(kind: PromoteKind) {
    if (!data || promoting) return;
    const target = extractPromoteTarget();
    if (!target) return;
    const previousBody = bodyRef.current;
    setPromoting(true);
    setError(null);

    let ok = false;
    let failMessage = 'Could not promote this note.';
    if (kind === 'task') {
      const result = await createTask({ title: target.text.slice(0, 200), scheduled_date: null });
      ok = result.ok;
      failMessage = result.error || 'Could not send to inbox.';
    } else if (kind === 'journal') {
      const result = await appendQuickBullet(data.todayDate, target.text.slice(0, 600));
      ok = result.ok;
      failMessage = result.error || 'Could not log to journal.';
    } else {
      const payload = vaultPayloadFromText(target.text);
      const result = await createVaultItem({
        title: payload.title,
        url: payload.url,
        kind: payload.kind,
      });
      ok = result.ok;
      failMessage = result.error || 'Could not save to vault.';
    }

    setPromoting(false);
    if (!ok) {
      setError(failMessage);
      return;
    }

    const nextBody = stripPromoted(previousBody, target);
    selectionRef.current = null;
    await persistBodyNow(nextBody);
    const message =
      kind === 'task' ? 'Sent to Inbox · Undo' : kind === 'journal' ? 'Logged to Journal · Undo' : 'Saved to Vault · Undo';
    setNotice({ message, previousBody });
  }

  async function undoPromote() {
    if (!notice) return;
    const previousBody = notice.previousBody;
    setNotice(null);
    await persistBodyNow(previousBody);
  }

  if (!data) return null;

  const showPromote = body.trim().length > 0;

  return (
    <section className="rounded-2xl border border-outline-subtle bg-surface/85 p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-headline text-[20px] leading-6 text-on-surface">Scratchpad</h2>
        <p className="font-mono text-[12px] tabular-nums text-on-surface-muted">{status}</p>
      </div>
      <textarea
        ref={textareaRef}
        value={body}
        maxLength={20000}
        placeholder="Undated notes, links, or working memory that stays across days…"
        aria-label="Scratchpad"
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          bodyRef.current = next;
          dirtyRef.current = next !== savedRef.current;
          setStatus(dirtyRef.current ? 'Unsaved' : 'Saved');
          if (dirtyRef.current) scheduleSave();
          else if (timerRef.current != null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
          }
        }}
        onSelect={rememberSelection}
        onKeyUp={rememberSelection}
        onMouseUp={rememberSelection}
        onKeyDown={onScratchKeyDown}
        onBlur={() => flush()}
        className={`mt-3 min-h-[120px] w-full resize-none rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2.5 font-body text-[16px] leading-6 text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`}
      />
      {showPromote ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={QUIET_PILL_CLASS}
            disabled={promoting}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void promote('task')}
          >
            → Task
          </button>
          <button
            type="button"
            className={QUIET_PILL_CLASS}
            disabled={promoting}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void promote('journal')}
          >
            → Journal
          </button>
          <button
            type="button"
            className={QUIET_PILL_CLASS}
            disabled={promoting}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void promote('vault')}
          >
            → Vault
          </button>
        </div>
      ) : null}
      {notice ? (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-2"
        >
          <p className="min-w-0 truncate font-body text-[13px] text-on-surface-variant">{notice.message}</p>
          <button type="button" className={QUIET_PILL_CLASS} onClick={() => void undoPromote()}>
            Undo
          </button>
        </div>
      ) : null}
      {saveConfirm ? (
        <p role="status" className="mt-2 font-body text-[13px] text-on-surface-variant">
          Saved
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 font-body text-[13px] text-on-surface-variant">
          {error}
        </p>
      ) : null}
    </section>
  );
}
