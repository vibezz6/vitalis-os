'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import { useVitalis } from '@/components/VitalisProvider';
import { createClient } from '@/lib/supabase/client';

const NAV_LINKS = [
  { href: '/', label: 'Bio-HUD' },
  { href: '/workouts', label: 'Room Gym' },
  { href: '/telemetry', label: 'Telemetry' },
  { href: '/notes', label: 'Mind Vault' },
] as const;

function isActivePath(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function HudShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data, ble, connectBle, disconnectBle, startBleSimulation, syncWhoop, syncingWhoop, whoopNotice } =
    useVitalis();
  const [signingOut, setSigningOut] = useState(false);
  const [bleHintOpen, setBleHintOpen] = useState(false);

  const bleLabel = useMemo(() => {
    if (ble.connecting) return 'LINKING…';
    if (ble.connected && ble.liveBpm != null) return `${ble.liveBpm} BPM`;
    if (ble.connected) return 'LIVE HR';
    return 'GO LIVE HR';
  }, [ble.connected, ble.connecting, ble.liveBpm]);

  const bleUnsupported = typeof window !== 'undefined' && !ble.supported;
  const bleHelp = bleUnsupported
    ? 'Web Bluetooth is not supported in this browser. Open MalexOS in Chrome or Edge on desktop or Android.'
    : ble.error
      ? ble.error
      : 'Enable Heart Rate Broadcast in the WHOOP app, then tap GO LIVE HR to stream live BPM. Use Sim HR to preview the live coach anytime.';

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
      router.push('/login');
      router.refresh();
    } catch {
      router.push('/login');
    } finally {
      setSigningOut(false);
    }
  };

  const handleLiveHrClick = () => {
    if (!ble.supported) {
      setBleHintOpen(true);
      return;
    }
    void connectBle();
  };

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="sticky top-0 z-40 border-b border-cyan-400/15 bg-[#070b14]/75 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
          <Link href="/" className="flex min-h-[48px] items-center gap-2 pr-2">
            <span className="vitalis-status-dot inline-block h-2.5 w-2.5 rounded-full bg-emerald-400" />
            <span className="font-mono text-sm tracking-[0.22em] text-cyan-100">MALEX // OS</span>
          </Link>

          {data?.levelInfo ? (
            <span className="hidden min-h-[36px] items-center rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 font-mono text-[11px] tracking-[0.16em] text-emerald-100 shadow-[0_0_18px_rgba(16,185,129,0.22)] sm:inline-flex">
              LVL {data.levelInfo.level} · {data.levelInfo.rankTitle}
            </span>
          ) : null}

          <nav className="hidden flex-1 items-center gap-1 md:flex" aria-label="Primary">
            {NAV_LINKS.map((link) => {
              const active = isActivePath(pathname, link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`min-h-[48px] rounded-full px-4 py-3 text-sm tracking-wide transition ${
                    active
                      ? 'bg-cyan-400/15 text-cyan-100 shadow-[0_0_18px_rgba(34,211,238,0.28)]'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              {ble.connected ? (
                <div className="flex items-center gap-2">
                  <span
                    className="vitalis-pulse min-h-[48px] rounded-full border px-3 py-3 font-mono text-xs"
                    style={{
                      borderColor: ble.zone?.color ?? '#ef4444',
                      color: ble.zone?.color ?? '#ef4444',
                      boxShadow: `0 0 16px ${ble.zone?.color ?? '#ef4444'}55`,
                    }}
                  >
                    {bleLabel}
                  </span>
                  <button
                    type="button"
                    onClick={disconnectBle}
                    className="min-h-[48px] rounded-full border border-rose-400/40 px-3 text-xs text-rose-200 hover:bg-rose-500/10"
                  >
                    Disconnect
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleLiveHrClick}
                    onFocus={() => setBleHintOpen(true)}
                    onBlur={() => setBleHintOpen(false)}
                    onMouseEnter={() => setBleHintOpen(true)}
                    onMouseLeave={() => setBleHintOpen(false)}
                    disabled={ble.connecting}
                    className="min-h-[48px] rounded-full border border-rose-400/40 bg-rose-500/10 px-3 font-mono text-xs tracking-wide text-rose-100 hover:bg-rose-500/20 disabled:opacity-60"
                    aria-describedby="ble-hr-help"
                  >
                    {bleLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      startBleSimulation();
                    }}
                    className="min-h-[48px] rounded-full border border-white/10 bg-white/[0.03] px-3 font-mono text-[11px] tracking-wide text-slate-300 hover:border-cyan-300/30 hover:bg-cyan-400/10 hover:text-cyan-100"
                  >
                    Sim HR
                  </button>
                </div>
              )}
              {bleHintOpen || ble.error ? (
                <p
                  id="ble-hr-help"
                  role="status"
                  className="absolute right-0 top-[calc(100%+8px)] z-50 w-64 rounded-xl border border-white/10 bg-[#070b14]/95 p-3 text-xs leading-5 text-slate-300 shadow-xl"
                >
                  {bleHelp}
                </p>
              ) : (
                <span id="ble-hr-help" className="sr-only">
                  {bleHelp}
                </span>
              )}
            </div>

            {data?.whoopConnected ? (
              <button
                type="button"
                onClick={() => {
                  void syncWhoop();
                }}
                disabled={syncingWhoop}
                className="inline-flex min-h-[48px] items-center rounded-full border border-emerald-400/35 bg-emerald-400/10 px-3 text-xs text-emerald-100 hover:bg-emerald-400/20 disabled:opacity-60"
              >
                <span className={syncingWhoop ? 'inline-block animate-spin' : undefined}>↻</span>
                <span className="ml-2">{syncingWhoop ? 'Syncing…' : 'Sync WHOOP'}</span>
              </button>
            ) : (
              <a
                href="/api/whoop/connect"
                className="inline-flex min-h-[48px] items-center rounded-full border border-emerald-300/50 bg-emerald-400/15 px-3 text-xs text-emerald-100 shadow-[0_0_18px_rgba(16,185,129,0.28)] hover:bg-emerald-400/25"
              >
                Connect WHOOP
              </a>
            )}

            <button
              type="button"
              onClick={() => {
                void handleSignOut();
              }}
              disabled={signingOut}
              className="min-h-[48px] rounded-full border border-white/10 px-3 text-xs text-slate-300 hover:bg-white/5 disabled:opacity-60"
            >
              {signingOut ? 'Signing out…' : 'Sign Out'}
            </button>
          </div>
        </div>

        {whoopNotice ? (
          <div
            role="status"
            aria-live="polite"
            className="border-t border-cyan-400/15 bg-cyan-400/10 px-4 py-2 text-center text-sm text-cyan-50"
          >
            {whoopNotice}
          </div>
        ) : null}
      </header>

      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 pb-24 pt-4 md:pb-8">{children}</div>

      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-cyan-400/15 bg-[#070b14]/90 px-2 py-2 backdrop-blur-xl md:hidden"
        aria-label="Mobile"
      >
        <div className="mx-auto grid max-w-lg grid-cols-4 gap-1">
          {NAV_LINKS.map((link) => {
            const active = isActivePath(pathname, link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`flex min-h-[48px] items-center justify-center rounded-xl px-2 text-center text-xs ${
                  active
                    ? 'bg-cyan-400/15 text-cyan-100 shadow-[0_0_16px_rgba(34,211,238,0.25)]'
                    : 'text-slate-300'
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
