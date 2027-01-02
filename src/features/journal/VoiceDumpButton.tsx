'use client';

import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Check } from 'lucide-react';
import { FOCUS_CLASS } from '@/components/ui/tokens';

interface VoiceProposalResponse {
  ok?: boolean;
  error?: string;
  transcript?: string;
  journalBullets?: string[];
  proposedTasks?: Array<{ title: string; checked: boolean }>;
  proposedDecisions?: string[];
}

export function VoiceDumpButton({
  onInsertMarkdown,
  onAddTasks,
}: {
  onInsertMarkdown: (markdown: string) => void;
  onAddTasks: (titles: string[]) => Promise<void>;
}) {
  const [phase, setPhase] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<{
    bullets: string[];
    tasks: Array<{ title: string; selected: boolean }>;
  } | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (phase !== 'recording') return;
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  useEffect(() => {
    return () => {
      recorderRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function uploadAudio(blob: Blob) {
    setPhase('transcribing');
    setError(null);
    try {
      const form = new FormData();
      const ext = blob.type.includes('mp4') ? 'm4a' : 'webm';
      form.append('file', new File([blob], `voice-dump.${ext}`, { type: blob.type || 'audio/webm' }));
      const res = await fetch('/api/voice/transcribe', { method: 'POST', body: form });
      const body = (await res.json().catch(() => ({}))) as VoiceProposalResponse;
      if (!res.ok || !body.ok) {
        throw new Error(body.error || 'Could not transcribe voice note.');
      }
      const bullets = body.journalBullets?.length
        ? body.journalBullets
        : body.transcript
          ? [body.transcript]
          : [];
      const tasks = (body.proposedTasks ?? []).map((t) => ({ title: t.title, selected: true }));
      setProposal({ bullets, tasks });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice transcription failed.');
    } finally {
      setPhase('idle');
      setSeconds(0);
    }
  }

  async function toggleRecording() {
    if (phase === 'recording') {
      recorderRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      return;
    }
    if (phase === 'transcribing') return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Audio recording is not supported in this browser.');
      return;
    }
    setError(null);
    setProposal(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        chunksRef.current = [];
        recorderRef.current = null;
        if (blob.size > 0) {
          void uploadAudio(blob);
        } else {
          setPhase('idle');
        }
      };
      recorder.start();
      setSeconds(0);
      setPhase('recording');
    } catch {
      setError('Microphone access was denied.');
      setPhase('idle');
    }
  }

  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        disabled={phase === 'transcribing'}
        onClick={() => void toggleRecording()}
        className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 font-body text-[12px] transition-colors ${FOCUS_CLASS} ${
          phase === 'recording'
            ? 'border-recovery-amber bg-recovery-amber/15 text-recovery-amber'
            : 'border-outline-subtle bg-surface-container-low text-on-surface-variant hover:border-outline hover:text-on-surface'
        }`}
      >
        {phase === 'recording' ? (
          <>
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            <span>Stop · {mm}:{ss}</span>
          </>
        ) : (
          <>
            <Mic className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{phase === 'transcribing' ? 'Transcribing…' : 'Voice dump'}</span>
          </>
        )}
      </button>

      {error ? (
        <p role="alert" className="font-body text-[12px] text-recovery-amber">
          {error}
        </p>
      ) : null}

      {proposal ? (
        <div className="flex flex-col gap-2 rounded-xl border border-outline bg-surface-container-low p-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.06em] text-on-surface-muted">
            Voice Brain-Dump Preview
          </p>
          {proposal.bullets.length > 0 ? (
            <ul className="list-disc space-y-1 pl-4 font-body text-[12px] text-on-surface">
              {proposal.bullets.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          ) : null}
          {proposal.tasks.length > 0 ? (
            <div className="flex flex-col gap-1 border-t border-outline-subtle/70 pt-2">
              <span className="font-mono text-[10px] uppercase text-on-surface-muted">
                Extracted Tasks
              </span>
              {proposal.tasks.map((task, idx) => (
                <label key={idx} className="flex items-center gap-2 font-body text-[12px] text-on-surface">
                  <input
                    type="checkbox"
                    checked={task.selected}
                    onChange={(e) =>
                      setProposal((prev) =>
                        prev
                          ? {
                              ...prev,
                              tasks: prev.tasks.map((item, j) =>
                                j === idx ? { ...item, selected: e.target.checked } : item,
                              ),
                            }
                          : null,
                      )
                    }
                  />
                  <span>{task.title}</span>
                </label>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={async () => {
                if (proposal.bullets.length > 0) {
                  onInsertMarkdown(proposal.bullets.map((b) => `- ${b}`).join('\n'));
                }
                const picked = proposal.tasks.filter((t) => t.selected).map((t) => t.title);
                if (picked.length > 0) {
                  await onAddTasks(picked);
                }
                setProposal(null);
              }}
              className={`inline-flex min-h-8 items-center gap-1 rounded-full border border-outline bg-surface-container-high px-3 font-body text-[12px] text-on-surface ${FOCUS_CLASS}`}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Insert into journal{proposal.tasks.some((t) => t.selected) ? ' & tasks' : ''}
            </button>
            <button
              type="button"
              onClick={() => setProposal(null)}
              className={`font-body text-[12px] text-on-surface-muted hover:text-on-surface ${FOCUS_CLASS}`}
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
