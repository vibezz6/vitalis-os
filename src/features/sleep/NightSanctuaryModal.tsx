'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Bell, BellOff, Minus, Moon, Plus, Sun } from 'lucide-react';
import { useOSActions, useOSData } from '@/components/OSProvider';
import { useToast } from '@/components/ui/ToastProvider';
import { FOCUS_CLASS } from '@/components/ui/tokens';
import { isMalexDesktopApp, postDesktopBridgeMessage } from '@/lib/desktop/bridge';
import type { SleepSanctuarySession } from '@/types/os';

interface NightSanctuaryModalProps {
  open: boolean;
  onClose: () => void;
}

function parseHHMM(raw: string | null | undefined): { hour: number; minute: number } {
  const value = (raw ?? '07:00').trim();
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return { hour: 7, minute: 0 };
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function formatHHMM(hour: number, minute: number): string {
  const h = ((hour % 24) + 24) % 24;
  const m = ((minute % 60) + 60) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatAlarm12h(hhmm: string): string {
  const { hour, minute } = parseHHMM(hhmm);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${String(h12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${suffix}`;
}

function shiftHHMM(hhmm: string, deltaMinutes: number): string {
  const { hour, minute } = parseHHMM(hhmm);
  const total = (((hour * 60 + minute + deltaMinutes) % 1440) + 1440) % 1440;
  return formatHHMM(Math.floor(total / 60), total % 60);
}

function nextAlarmISO(hhmm: string, now: Date): string {
  const { hour, minute } = parseHHMM(hhmm);
  const candidate = new Date(now.getTime());
  candidate.setHours(hour, minute, 0, 0);
  if (candidate.getTime() <= now.getTime() + 60_000) {
    candidate.setDate(candidate.getDate() + 1);
  }
  return candidate.toISOString();
}

function extractKeepOpenApps(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

export function NightSanctuaryModal({ open, onClose }: NightSanctuaryModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { data } = useOSData();
  const { syncWhoop, updateProfile, refresh } = useOSActions();
  const { showToast } = useToast();

  const profileAlarm = data?.profile.sleep_default_wake_hhmm ?? '07:00';
  const whitelist = useMemo(
    () => extractKeepOpenApps(data?.profile.sleep_keep_open_apps),
    [data?.profile.sleep_keep_open_apps],
  );

  const [alarmTimeDraft, setAlarmTimeDraft] = useState<string | null>(null);
  const [alarmEnabled, setAlarmEnabled] = useState(true);
  const [activeSession, setActiveSession] = useState<SleepSanctuarySession | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowDate, setNowDate] = useState<Date | null>(null);
  const startedForOpenRef = useRef(false);
  const startAbortRef = useRef<AbortController | null>(null);
  const alarmTime = alarmTimeDraft ?? profileAlarm;

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  // 1-minute wall-clock tick ONLY while Night Sanctuary is open (near-0% GPU, snaps on wake)
  useEffect(() => {
    if (!open) return;
    const immediateId = window.setTimeout(() => setNowDate(new Date()), 0);
    const msToNextMinute = 60_000 - (Date.now() % 60_000) + 120;
    let intervalId: number | null = null;
    const timeoutId = window.setTimeout(() => {
      setNowDate(new Date());
      intervalId = window.setInterval(() => setNowDate(new Date()), 60_000);
    }, msToNextMinute);
    const onVisible = () => {
      if (document.visibilityState === 'visible') setNowDate(new Date());
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(immediateId);
      window.clearTimeout(timeoutId);
      if (intervalId != null) window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      startAbortRef.current?.abort();
      startAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      startedForOpenRef.current = false;
      startAbortRef.current?.abort();
      startAbortRef.current = null;
      return;
    }
    if (startedForOpenRef.current) return;
    startedForOpenRef.current = true;

    const plannedWakeAt = alarmEnabled ? nextAlarmISO(alarmTime, new Date()) : null;
    const desktopOwned = isMalexDesktopApp();
    postDesktopBridgeMessage('sleepModeStart', {
      alarmTime,
      alarmEnabled,
      soundName: 'WarmBell',
    });

    // When running inside the native macOS app, SleepSanctuaryEngine owns the API POST/PATCH
    // with accurate closed-app telemetry and alarm state — avoid creating a duplicate ghost row.
    if (desktopOwned) return;

    startAbortRef.current?.abort();
    const controller = new AbortController();
    startAbortRef.current = controller;

    void fetch('/api/sleep/sanctuary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        planned_wake_at: plannedWakeAt,
        alarm_enabled: alarmEnabled,
        alarm_sound: 'WarmBell',
        kept_open_apps: whitelist,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { session?: SleepSanctuarySession } | null) => {
        if (!controller.signal.aborted && json?.session) {
          setActiveSession(json.session);
        }
      })
      .catch(() => undefined);
  }, [alarmEnabled, alarmTime, open, whitelist]);

  const persistAlarmChange = useCallback(
    async (nextTime: string, nextEnabled: boolean) => {
      setAlarmTimeDraft(nextTime);
      setAlarmEnabled(nextEnabled);
      postDesktopBridgeMessage('sleepModeUpdateAlarm', {
        alarmTime: nextTime,
        alarmEnabled: nextEnabled,
        soundName: 'WarmBell',
      });
      await updateProfile({ sleep_default_wake_hhmm: nextTime });
    },
    [updateProfile],
  );

  const handleDismiss = useCallback(
    async (wakeSource: 'whoop_early' | 'manual') => {
      if (busy) return;
      setBusy(true);
      try {
        const desktopOwned = isMalexDesktopApp();
        postDesktopBridgeMessage(
          wakeSource === 'whoop_early' ? 'sleepModeWhoopEarly' : 'sleepModeDismiss',
          { sessionId: activeSession?.id ?? null },
        );

        if (!desktopOwned) {
          await fetch('/api/sleep/sanctuary', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: activeSession?.id,
              wake_source: wakeSource,
            }),
          }).catch(() => undefined);
        }

        setActiveSession(null);
        onClose();

        if (wakeSource === 'whoop_early') {
          showToast({
            message: 'Morning Briefing — alarm canceled, syncing WHOOP…',
          });
          void syncWhoop('incremental').then(() => refresh(true));
        } else {
          void refresh(true);
        }
      } finally {
        setBusy(false);
      }
    },
    [activeSession?.id, busy, onClose, refresh, showToast, syncWhoop],
  );

  const timeZone = data?.profile.timezone ?? undefined;
  const formattedClock = useMemo(() => {
    if (!nowDate) return '—:—';
    try {
      return new Intl.DateTimeFormat('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZone,
      }).format(nowDate);
    } catch {
      return nowDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
  }, [nowDate, timeZone]);

  const formattedDate = useMemo(() => {
    if (!nowDate) return 'Night Sanctuary';
    try {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        timeZone,
      }).format(nowDate);
    } catch {
      return nowDate.toDateString();
    }
  }, [nowDate, timeZone]);

  const isDesktop = isMalexDesktopApp();

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        void handleDismiss('manual');
      }}
      className="sanctuary-dialog"
    >
      <div className="flex w-full items-center justify-between px-6 py-5 sm:px-10">
        <div className="flex items-center gap-2.5 text-on-surface-muted/70">
          <Moon className="h-3.5 w-3.5 text-sleep-indigo" aria-hidden="true" />
          <span id={titleId} className="font-mono text-[12px] tracking-[0.04em]">
            MalexOS · Night Sanctuary
          </span>
        </div>
        <span className="font-mono text-[11px] text-on-surface-muted/50">
          True-Black OLED · Zero-GPU Rest
        </span>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <p className="font-mono text-[12px] tracking-[0.08em] uppercase text-on-surface-muted/60">
          {formattedDate}
        </p>

        <div className="mt-3 font-mono text-[64px] leading-none font-normal tracking-[-0.03em] text-on-surface tabular-nums sm:text-[84px]">
          {formattedClock}
        </div>

        <div className="mt-8 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-outline-subtle/70 bg-surface/60 px-4 py-2">
          <button
            type="button"
            onClick={() => void persistAlarmChange(alarmTime, !alarmEnabled)}
            className={`inline-flex min-h-9 items-center gap-2 rounded-full px-2.5 font-mono text-[12px] transition-colors duration-100 ${FOCUS_CLASS} ${
              alarmEnabled ? 'text-on-surface' : 'text-on-surface-muted/60'
            }`}
            aria-pressed={alarmEnabled}
          >
            {alarmEnabled ? (
              <Bell className="h-3.5 w-3.5 text-sleep-indigo" aria-hidden="true" />
            ) : (
              <BellOff className="h-3.5 w-3.5 text-on-surface-muted/60" aria-hidden="true" />
            )}
            <span className="tabular-nums">
              {alarmEnabled
                ? `Wake ${formatAlarm12h(alarmTime)} · Warm Bell · Armed`
                : `Alarm Off (${formatAlarm12h(alarmTime)})`}
            </span>
          </button>

          <div className="flex items-center gap-1 border-l border-outline-subtle/70 pl-2">
            <button
              type="button"
              onClick={() => void persistAlarmChange(shiftHHMM(alarmTime, -15), true)}
              aria-label="Move wake alarm 15 minutes earlier"
              className={`inline-flex h-8 items-center gap-1 rounded-full border border-outline-subtle/70 px-2.5 font-mono text-[11px] text-on-surface-muted transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <Minus className="h-3 w-3" aria-hidden="true" />
              15m
            </button>
            <button
              type="button"
              onClick={() => void persistAlarmChange(shiftHHMM(alarmTime, 15), true)}
              aria-label="Move wake alarm 15 minutes later"
              className={`inline-flex h-8 items-center gap-1 rounded-full border border-outline-subtle/70 px-2.5 font-mono text-[11px] text-on-surface-muted transition-colors hover:border-outline hover:text-on-surface ${FOCUS_CLASS}`}
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              15m
            </button>
          </div>
        </div>

        <p className="mt-5 max-w-xl font-mono text-[12px] leading-5 text-on-surface-muted/65">
          {isDesktop
            ? `Mac app rest active · Kept open: Finder${whitelist.length > 0 ? ` + ${whitelist.length} whitelisted` : ''} · Display sleep ready · Apple Focus: Sleep`
            : 'Browser Night Sanctuary active · Use MalexOS Mac app for automatic app closing & hardware wake alarm'}
        </p>

        <div className="mt-10 flex flex-col items-center gap-3">
          <button
            type="button"
            autoFocus
            disabled={busy}
            onClick={() => void handleDismiss('whoop_early')}
            className={`inline-flex min-h-12 items-center gap-2.5 rounded-full bg-primary px-7 font-body text-[14px] font-medium text-on-primary transition-[opacity,transform] duration-100 hover:opacity-90 active:scale-[0.985] disabled:opacity-60 ${FOCUS_CLASS}`}
          >
            <Sun className="h-4 w-4" aria-hidden="true" />
            <span>WHOOP Woke Me Early</span>
          </button>
          <p className="font-mono text-[11px] text-on-surface-muted/60">
            Cancels alarm · Logs actual wake · Syncs WHOOP Morning Briefing
          </p>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDismiss('manual')}
            className={`mt-2 inline-flex min-h-10 items-center rounded-full px-4 font-body text-[13px] text-on-surface-muted/70 transition-colors hover:text-on-surface ${FOCUS_CLASS}`}
          >
            Dismiss Sleep Mode
          </button>
        </div>
      </div>

      <div className="flex w-full items-center justify-center px-6 py-4">
        <span className="font-mono text-[11px] text-on-surface-muted/40">
          Esc to dismiss · AirPods Pro 3 · Apple Focus Sleep
        </span>
      </div>
    </dialog>
  );
}
