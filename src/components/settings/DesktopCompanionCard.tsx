'use client';

import { useEffect, useRef, useState } from 'react';
import { formatLastSyncedCompact } from '@/lib/format';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const CARD = 'flex scroll-mt-32 flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface p-5 sm:p-6';
const CARD_TITLE = 'font-headline text-[20px] leading-6 text-on-surface';
const CARD_DESC = 'font-body text-[13px] leading-5 text-on-surface-muted';
const BLOCK_TITLE = 'font-body text-[14px] leading-5 font-medium text-on-surface';
const LABEL = 'font-body text-[12px] leading-4 font-medium text-on-surface-muted';
const MONO = 'font-mono text-[12px] leading-4 text-on-surface-muted tabular-nums';
const BTN_BASE = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 py-2 font-body text-[13px] leading-5 font-medium transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
const BTN_SECONDARY = `${BTN_BASE} border border-outline-subtle bg-surface-container-low text-on-surface hover:border-outline hover:bg-surface-container-high`;
const BTN_QUIET = `${BTN_BASE} text-on-surface-muted hover:bg-surface-container-low hover:text-on-surface`;
const ALERT_BOX = 'rounded-xl border border-outline-subtle bg-surface-container-low px-4 py-3';

interface DeviceRow {
  id: string;
  label: string;
  app_version: string | null;
  last_seen_at: string | null;
  tracking_paused: boolean;
  revoked_at: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readDevice(value: unknown): DeviceRow | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id.trim() === '') return null;
  return {
    id: value.id,
    label: typeof value.label === 'string' && value.label.trim() !== '' ? value.label : 'Mac',
    app_version: typeof value.app_version === 'string' ? value.app_version : null,
    last_seen_at: typeof value.last_seen_at === 'string' ? value.last_seen_at : null,
    tracking_paused: value.tracking_paused === true,
    revoked_at: typeof value.revoked_at === 'string' ? value.revoked_at : null,
  };
}

function readDevices(payload: unknown): DeviceRow[] {
  const raw = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.devices)
      ? payload.devices
      : [];
  return raw
    .map(readDevice)
    .filter((device): device is DeviceRow => device != null && device.revoked_at == null);
}

function latestSeen(devices: DeviceRow[]): string | null {
  let latest: string | null = null;
  let latestMs = 0;
  for (const device of devices) {
    if (!device.last_seen_at) continue;
    const ms = Date.parse(device.last_seen_at);
    if (!Number.isFinite(ms) || ms < latestMs) continue;
    latestMs = ms;
    latest = device.last_seen_at;
  }
  return latest;
}

async function readError(res: Response, fallback: string): Promise<string> {
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  return json.error || fallback;
}

export function DesktopCompanionCard() {
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const lastDevicesFetchAtRef = useRef(0);
  const refreshControllerRef = useRef<AbortController | null>(null);

  async function fetchDevices(signal?: AbortSignal): Promise<DeviceRow[]> {
    const res = await fetch('/api/desktop/devices', { cache: 'no-store', signal });
    if (!res.ok) {
      throw new Error(await readError(res, 'Could not load paired Macs.'));
    }
    const json: unknown = await res.json().catch(() => ({}));
    return readDevices(json);
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/desktop/devices', { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(await readError(res, 'Could not load paired Macs.'));
        }
        const json: unknown = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        setDevices(readDevices(json));
        lastDevicesFetchAtRef.current = Date.now();
        setError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setDevices([]);
        setError(err instanceof Error && err.message ? err.message : 'Could not load paired Macs.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const refreshDevices = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastDevicesFetchAtRef.current < 15_000) return;
      lastDevicesFetchAtRef.current = Date.now();
      refreshControllerRef.current?.abort();
      const controller = new AbortController();
      refreshControllerRef.current = controller;
      void fetchDevices(controller.signal)
        .then((next) => {
          if (controller.signal.aborted) return;
          setDevices(next);
          setError(null);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          setError(err instanceof Error && err.message ? err.message : 'Could not load paired Macs.');
        });
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshDevices();
    };

    window.addEventListener('focus', refreshDevices);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', refreshDevices);
      document.removeEventListener('visibilitychange', onVisible);
      refreshControllerRef.current?.abort();
      refreshControllerRef.current = null;
    };
  }, []);

  async function reloadDevices() {
    const next = await fetchDevices();
    setDevices(next);
  }

  async function togglePaused(device: DeviceRow) {
    setBusyId(device.id);
    setError(null);
    try {
      const res = await fetch('/api/desktop/devices', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: device.id, tracking_paused: !device.tracking_paused }),
      });
      if (!res.ok) {
        throw new Error(await readError(res, 'Could not update tracking.'));
      }
      await reloadDevices();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not update tracking.');
    } finally {
      setBusyId(null);
    }
  }

  async function revokeDevice(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/desktop/devices?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        throw new Error(await readError(res, 'Could not revoke this Mac.'));
      }
      setConfirmId(null);
      await reloadDevices();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not revoke this Mac.');
    } finally {
      setBusyId(null);
    }
  }

  const lastSeenAt = latestSeen(devices);
  const heartbeat = loading
    ? 'Checking…'
    : error && devices.length === 0
      ? 'Could not check Mac status'
      : devices.length === 0
        ? 'No Mac paired yet'
        : lastSeenAt
          ? `Last seen ${formatLastSyncedCompact(lastSeenAt)}`
          : 'Last seen —';
  const heartbeatDot = devices.length === 0 || error ? 'bg-outline' : 'bg-on-surface';

  return (
    <section id="malexos-desktop" aria-labelledby="malexos-desktop-title" className={CARD}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="malexos-desktop-title" className={CARD_TITLE}>
            MalexOS Desktop
          </h2>
          <p className={CARD_DESC}>Pair a Mac to sync privacy-safe focus categories with WHOOP.</p>
        </div>
        <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-outline-subtle bg-surface-container-low px-3 font-body text-[12px] leading-4 font-medium text-on-surface">
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${heartbeatDot}`} />
          {heartbeat}
        </span>
      </header>

      <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-outline-subtle pt-4">
        <span className={LABEL}>Active devices</span>
        <span className="font-mono text-[14px] leading-5 text-on-surface tabular-nums">
          {loading ? '—' : devices.length}
        </span>
      </div>

      {error ? (
        <p role="alert" className={`${ALERT_BOX} font-body text-[13px] leading-5 text-on-surface`}>
          {error}
        </p>
      ) : null}

      {devices.length > 0 ? (
        <ul className="flex flex-col divide-y divide-outline-subtle rounded-xl border border-outline-subtle bg-surface">
          {devices.map((device) => {
            const busy = busyId === device.id;
            return (
              <li key={device.id} className="flex min-h-11 flex-col gap-3 px-3.5 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-body text-[14px] text-on-surface">{device.label}</p>
                    <p className={MONO}>
                      {device.app_version ? `v${device.app_version}` : 'Version unknown'}
                      {' · '}
                      {device.last_seen_at
                        ? `Last seen ${formatLastSyncedCompact(device.last_seen_at)}`
                        : 'Last seen —'}
                      {device.tracking_paused ? ' · Paused' : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void togglePaused(device)}
                      className={BTN_SECONDARY}
                    >
                      {device.tracking_paused ? 'Resume tracking' : 'Pause tracking'}
                    </button>
                    {confirmId === device.id ? null : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmId(device.id)}
                        className={BTN_QUIET}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
                {confirmId === device.id ? (
                  <div
                    role="group"
                    aria-label={`Confirm revoke ${device.label}`}
                    className={`${ALERT_BOX} flex flex-wrap items-center justify-between gap-3`}
                  >
                    <p className="min-w-0 flex-1 font-body text-[13px] leading-5 text-on-surface-variant">
                      Revoke {device.label}? This Mac will stop uploading activity until you pair it again.
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmId(null)}
                        className={BTN_QUIET}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void revokeDevice(device.id)}
                        className={BTN_SECONDARY}
                      >
                        {busy ? 'Revoking…' : 'Confirm revoke'}
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : loading ? (
        <p className={CARD_DESC}>Loading paired Macs…</p>
      ) : (
        <p className={CARD_DESC}>No Mac paired yet.</p>
      )}

      <div className="flex flex-col gap-3">
        <h3 className={BLOCK_TITLE}>Set up MalexOS.app</h3>
        <ol className="flex flex-col gap-2">
          <li className="rounded-xl border border-outline-subtle bg-surface-container-low p-4 font-body text-[13px] leading-5 text-on-surface-variant">
            <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">1 · </span>
            Build &amp; install <span className="font-mono text-[12px] text-on-surface">MalexOS.app</span>{' '}
            (<span className="font-mono text-[12px] text-on-surface">scripts/build-macos-app.sh</span> →{' '}
            <span className="font-mono text-[12px] text-on-surface">desktop/dist/Install MalexOS.command</span>)
          </li>
          <li className="rounded-xl border border-outline-subtle bg-surface-container-low p-4 font-body text-[13px] leading-5 text-on-surface-variant">
            <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">2 · </span>
            Open MalexOS.app and sign in once — your Mac pairs automatically with zero token copy-paste
          </li>
          <li className="rounded-xl border border-outline-subtle bg-surface-container-low p-4 font-body text-[13px] leading-5 text-on-surface-variant">
            <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">3 · </span>
            Grant optional macOS Screen Recording (for on-demand ⌘⇧V Vision OCR) &amp; Notifications
          </li>
          <li className="rounded-xl border border-outline-subtle bg-surface-container-low p-4 font-body text-[13px] leading-5 text-on-surface-variant">
            <span className="font-mono text-[12px] tabular-nums text-on-surface-muted">4 · </span>
            Confirm Last seen updates right here and live WHOOP recovery appears in your Menu Bar
          </li>
        </ol>
      </div>

      <p className="max-w-[65ch] font-body text-[13px] leading-5 text-pretty text-on-surface-muted">
        &ldquo;Stores privacy-safe 5-minute app categories only — never screenshots, passwords, or window titles.
        Password managers, banking, and private windows are automatically redacted.&rdquo;
      </p>
    </section>
  );
}
