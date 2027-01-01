'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight, Bell, BookOpenCheck, FolderCheck, Moon } from 'lucide-react';
import { useOSActions, useOSData } from '@/components/OSProvider';
import {
  CARD_CLASS,
  FOCUS_CLASS,
  INSET_CLASS,
  INPUT_CLASS,
  PRIMARY_PILL_CLASS,
  TITLE_CLASS,
} from '@/components/ui/tokens';
import type { MalexMathSummary } from '@/lib/integrations/malex-math';

function parseKeepOpen(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

export function V2EcosystemSettingsCard() {
  const { data } = useOSData();
  const { updateProfile } = useOSActions();

  const [alarmDraft, setAlarmDraft] = useState<string | null>(null);
  const [whitelistDraft, setWhitelistDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [mathStatus, setMathStatus] = useState<MalexMathSummary | null>(null);

  const alarmTime = alarmDraft ?? data?.profile.sleep_default_wake_hhmm ?? '07:00';
  const whitelistRaw =
    whitelistDraft ?? parseKeepOpen(data?.profile.sleep_keep_open_apps).join(', ');

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/integrations/malex-math', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: MalexMathSummary | null) => {
        if (!controller.signal.aborted && json) setMathStatus(json);
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, []);

  async function handleSave() {
    setSaving(true);
    setSavedNotice(null);
    const cleanedWhitelist = whitelistRaw
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 24);

    const res = await updateProfile({
      sleep_default_wake_hhmm: alarmTime,
      sleep_keep_open_apps: cleanedWhitelist,
    });
    setSaving(false);
    setSavedNotice(res.ok ? 'Saved Sleep Sanctuary defaults.' : res.error ?? 'Save failed.');
  }

  return (
    <section id="v2-ecosystem" aria-labelledby="v2-ecosystem-title" className={CARD_CLASS}>
      <header className="flex flex-col gap-1">
        <h2 id="v2-ecosystem-title" className={TITLE_CLASS}>
          Sleep Sanctuary, Lock-In &amp; Ecosystem
        </h2>
        <p className="font-body text-[13px] leading-5 text-on-surface-muted">
          Overnight rest defaults, Keep-Open Mac app whitelist, Malex Math bridge, and Apple Focus +
          1-way Obsidian Mirror status.
        </p>
      </header>

      <div className={`${INSET_CLASS} flex flex-col gap-4 p-4`}>
        <div className="flex items-center gap-2">
          <Moon className="h-4 w-4 text-sleep-indigo" aria-hidden="true" />
          <h3 className="font-body text-[14px] font-semibold text-on-surface">
            Sleep Mode · Night Sanctuary
          </h3>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="sleep-alarm-time"
              className="inline-flex items-center gap-1.5 font-mono text-[11px] text-on-surface-muted"
            >
              <Bell className="h-3 w-3" aria-hidden="true" />
              Default Wake Time
            </label>
            <input
              id="sleep-alarm-time"
              type="time"
              value={alarmTime}
              onChange={(e) => setAlarmDraft(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="sleep-whitelist"
              className="font-mono text-[11px] text-on-surface-muted"
            >
              Keep-Open Mac Whitelist (bundle IDs)
            </label>
            <input
              id="sleep-whitelist"
              type="text"
              value={whitelistRaw}
              onChange={(e) => setWhitelistDraft(e.target.value)}
              placeholder="com.spotify.client, com.apple.Music"
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className={PRIMARY_PILL_CLASS}
          >
            {saving ? 'Saving…' : 'Save Sleep defaults'}
          </button>
          {savedNotice ? (
            <span role="status" className="font-mono text-[12px] text-on-surface-variant">
              {savedNotice}
            </span>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className={`${INSET_CLASS} flex flex-col gap-2 p-4`}>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-body text-[14px] font-medium text-on-surface">
              <BookOpenCheck className="h-4 w-4 text-on-surface-muted" aria-hidden="true" />
              Malex Math Bridge
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${
                mathStatus?.configured && mathStatus.connected
                  ? 'text-recovery-green'
                  : 'text-on-surface-muted'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  mathStatus?.configured && mathStatus.connected ? 'bg-recovery-green' : 'bg-outline'
                }`}
              />
              {mathStatus?.configured && mathStatus.connected ? 'Connected' : 'Env Required'}
            </span>
          </div>
          <p className="font-body text-[12px] leading-5 text-on-surface-muted">
            {mathStatus?.configured && mathStatus.connected
              ? `Read-only bridge active · ${mathStatus.dueReviewsCount} FSRS reviews due · ${mathStatus.streakDays}d streak.`
              : 'Add MALEX_MATH_SUPABASE_URL and MALEX_MATH_SUPABASE_SERVICE_KEY to Vercel Production env to sync mastery & due FSRS reviews.'}
          </p>
          <a
            href={mathStatus?.launchUrl ?? 'https://malex-app.vercel.app'}
            target="_blank"
            rel="noreferrer"
            className={`mt-auto inline-flex items-center gap-1 font-mono text-[11px] text-on-surface-variant hover:text-on-surface ${FOCUS_CLASS}`}
          >
            malex-app.vercel.app
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>

        <div className={`${INSET_CLASS} flex flex-col gap-2 p-4`}>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-body text-[14px] font-medium text-on-surface">
              <FolderCheck className="h-4 w-4 text-on-surface-muted" aria-hidden="true" />
              Apple Focus &amp; Obsidian
            </span>
            <span className="font-mono text-[11px] text-on-surface-muted">Mac Native</span>
          </div>
          <p className="font-body text-[12px] leading-5 text-on-surface-muted">
            Configure Lock-In &amp; Sleep Apple Focus Start/End Shortcuts (AirPods Pro 3 ready),
            CGEventSource Idle Guard threshold, and 1-way local Obsidian Snap Markdown mirror inside
            MalexOS Mac Preferences. Security-Ops vaults are blocked automatically.
          </p>
        </div>
      </div>
    </section>
  );
}
