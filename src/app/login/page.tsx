'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useId, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

type AuthTab = 'signin' | 'claim';

interface SetupResponse {
  allowed?: boolean;
  error?: string;
}

function getInitialAuthError(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  if (params.get('error') === 'unauthorized_account') {
    return 'This MalexOS instance is locked to its owner account.';
  }
  return null;
}

export default function LoginPage() {
  const router = useRouter();
  const emailId = useId();
  const passwordId = useId();
  const [tab, setTab] = useState<AuthTab>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(() => getInitialAuthError());
  const [status, setStatus] = useState<string | null>(null);

  const switchTab = (next: AuthTab) => {
    setTab(next);
    setError(null);
    setStatus(null);
    setShowPassword(false);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setStatus(null);

    try {
      const supabase = createClient();

      if (tab === 'claim') {
        const setupRes = await fetch('/api/auth/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        const setupJson = (await setupRes.json().catch(() => ({}))) as SetupResponse;
        if (!setupRes.ok || !setupJson.allowed) {
          throw new Error(setupJson.error || 'This email is not allowed to claim the owner account.');
        }

        const { data, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
        });
        if (signUpError) {
          throw new Error(signUpError.message);
        }

        if (data.session) {
          router.push('/');
          router.refresh();
          return;
        }

        if (data.user && data.user.identities && data.user.identities.length === 0) {
          throw new Error('That owner account already exists. Switch to Sign In.');
        }

        setStatus('Owner account created. Check your email to verify access, then sign in.');
        return;
      }

      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
      if (signInError) {
        throw new Error(signInError.message);
      }
      router.push('/');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete authentication.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-full flex-1 items-center justify-center px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border border-cyan-400/20 bg-[#070b14]/80 p-6 shadow-[0_0_60px_rgba(34,211,238,0.12)] backdrop-blur-xl">
        <p className="font-mono text-[11px] tracking-[0.32em] text-cyan-200">MALEX // OS</p>
        <h1 className="mt-2 text-3xl font-semibold text-white">Access MalexOS</h1>
        <p className="mt-2 text-sm text-slate-400">
          Single-owner password lock for this self-hosted personal Bio-OS.
        </p>

        <div className="mt-6 grid grid-cols-2 gap-2" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'signin'}
            onClick={() => switchTab('signin')}
            className={`min-h-[48px] rounded-2xl border px-3 text-sm ${
              tab === 'signin'
                ? 'border-cyan-300/70 bg-cyan-400/15 text-cyan-50'
                : 'border-white/10 text-slate-300 hover:bg-white/5'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'claim'}
            onClick={() => switchTab('claim')}
            className={`min-h-[48px] rounded-2xl border px-3 text-sm ${
              tab === 'claim'
                ? 'border-emerald-300/70 bg-emerald-400/15 text-emerald-50'
                : 'border-white/10 text-slate-300 hover:bg-white/5'
            }`}
          >
            Claim Owner Account
          </button>
        </div>

        <form className="mt-6 space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <div>
            <label htmlFor={emailId} className="mb-2 block text-sm text-slate-200">
              Email
            </label>
            <input
              id={emailId}
              name="email"
              type="email"
              autoComplete="email"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="min-h-[48px] w-full rounded-2xl border border-white/15 bg-black/30 px-4 text-white focus-visible:border-cyan-400"
            />
          </div>

          <div>
            <label htmlFor={passwordId} className="mb-2 block text-sm text-slate-200">
              Password
            </label>
            <div className="flex gap-2">
              <input
                id={passwordId}
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={tab === 'claim' ? 'new-password' : 'current-password'}
                required
                minLength={6}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="min-h-[48px] w-full rounded-2xl border border-white/15 bg-black/30 px-4 text-white focus-visible:border-cyan-400"
              />
              <button
                type="button"
                aria-pressed={showPassword}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((value) => !value)}
                className="min-h-[48px] min-w-[48px] rounded-2xl border border-white/10 px-3 text-xs text-slate-200 hover:bg-white/5"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          {error ? (
            <p role="alert" aria-live="assertive" className="rounded-2xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-100">
              {error}
            </p>
          ) : null}
          {status ? (
            <p role="status" aria-live="polite" className="rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100">
              {status}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-[48px] w-full rounded-2xl border border-cyan-300/40 bg-cyan-400/15 text-sm font-medium text-cyan-50 hover:bg-cyan-400/25 disabled:opacity-60"
          >
            {submitting ? 'Working…' : tab === 'claim' ? 'Claim Owner Account' : 'Sign In'}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-500">
          <Link href="/privacy" className="text-cyan-300/80 underline-offset-4 hover:underline">
            Privacy Policy
          </Link>
        </p>
      </section>
    </main>
  );
}
