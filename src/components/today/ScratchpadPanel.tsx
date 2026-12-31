'use client';

import { useEffect, useRef, useState } from 'react';
import { useOS } from '@/components/OSProvider';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';

type SaveStatus = 'Saved' | 'Saving…' | 'Unsaved';

export function ScratchpadPanel() {
  const { data, saveScratchpad } = useOS();
  const serverBody = data?.scratchpad?.body ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>('Saved');
  const [error, setError] = useState<string | null>(null);
  const body = draft ?? serverBody;
  const bodyRef = useRef(body);
  const savedRef = useRef(serverBody);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const saveScratchpadRef = useRef(saveScratchpad);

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

  if (!data) return null;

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
        onBlur={() => flush()}
        className={`mt-3 min-h-[120px] w-full resize-none rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2.5 font-body text-[16px] leading-6 text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`}
      />
      {error ? (
        <p role="alert" className="mt-2 font-body text-[13px] text-on-surface-variant">
          {error}
        </p>
      ) : null}
    </section>
  );
}
