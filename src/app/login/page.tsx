'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, type KeyboardEvent, type SubmitEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

type AuthTab = 'signin' | 'claim';

interface SetupResponse {
  allowed?: boolean;
  error?: string;
}

const TABS: ReadonlyArray<{ id: AuthTab; label: string }> = [
  { id: 'signin', label: 'Sign in' },
  { id: 'claim', label: 'Claim owner account' },
];

const INPUT_CLASS =
  'min-h-11 w-full rounded-lg border border-outline bg-surface-container-low py-2.5 font-body text-[14px] text-on-surface transition-colors duration-100 focus:border-on-surface-muted';

function handleImeSafeEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

export default function LoginPage() {
  const router = useRouter();
  const emailId = useId();
  const passwordId = useId();
  const tabsId = useId();
  const panelId = useId();
  const [tab, setTab] = useState<AuthTab>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('error') !== 'unauthorized_account') return;

    const timer = window.setTimeout(() => {
      setError('This MalexOS instance is locked to its owner account.');
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const switchTab = (next: AuthTab) => {
    if (next === tab) return;
    setTab(next);
    setError(null);
    setStatus(null);
    setShowPassword(false);
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    let next: AuthTab | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') next = tab === 'signin' ? 'claim' : 'signin';
    if (e.key === 'Home') next = 'signin';
    if (e.key === 'End') next = 'claim';
    if (!next) return;
    e.preventDefault();
    switchTab(next);
    document.getElementById(`${tabsId}-${next}`)?.focus();
  };

  const handleSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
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
          throw new Error('That owner account already exists. Switch to Sign in.');
        }

        setStatus('Owner account created. Check your email to verify access, then sign in.');
        return;
      }

      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
      if (signInError) {
        throw new Error(signInError.message);
      }
      const nextParam = new URLSearchParams(window.location.search).get('next');
      const destination = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/';
      router.push(destination);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete authentication.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative flex min-h-screen w-full flex-col items-center justify-center overflow-hidden bg-background px-6 py-12 font-body text-on-surface">
      <div aria-hidden="true" className="vault-aura pointer-events-none absolute inset-0" />
      <div className="relative z-10 flex w-full max-w-[420px] flex-col items-center gap-8">
        <header className="flex flex-col items-center gap-2 text-center">
          <div className="flex items-center gap-2.5">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-recovery-green" aria-hidden="true" />
            <h1 className="font-display text-[36px] leading-[42px] text-on-surface sm:text-[48px] sm:leading-[54px]">
              Welcome, Alex
            </h1>
          </div>
          <p className="font-body text-[14px] text-on-surface-muted text-pretty">Private biometric workspace</p>
        </header>

        <section
          aria-label="Authentication"
          className="flex w-full flex-col gap-6 rounded-2xl border border-outline bg-surface p-6 sm:p-8"
        >
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 rounded-full border border-outline-subtle bg-background p-1"
          >
            {TABS.map((item) => {
              const selected = tab === item.id;
              return (
                <button
                  key={item.id}
                  id={`${tabsId}-${item.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={panelId}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => switchTab(item.id)}
                  onKeyDown={handleTabKeyDown}
                  className={`min-h-11 rounded-full px-3 py-2 font-body text-[12px] font-medium transition-colors duration-100 ${
                    selected
                      ? 'bg-surface-container-high text-on-surface'
                      : 'bg-transparent text-on-surface-muted hover:text-on-surface'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div id={panelId} role="tabpanel" aria-labelledby={`${tabsId}-${tab}`}>
            <form className="flex flex-col gap-5" onSubmit={(event) => void handleSubmit(event)}>
              <div className="flex flex-col gap-1.5">
                <label htmlFor={emailId} className="font-body text-[12px] font-medium text-on-surface-muted">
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
                  onKeyDown={handleImeSafeEnter}
                  className={`${INPUT_CLASS} px-3.5`}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor={passwordId} className="font-body text-[12px] font-medium text-on-surface-muted">
                  Password
                </label>
                <div className="relative flex items-center">
                  <input
                    id={passwordId}
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={tab === 'claim' ? 'new-password' : 'current-password'}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    minLength={6}
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    onKeyDown={handleImeSafeEnter}
                    className={`${INPUT_CLASS} pr-12 pl-3.5`}
                  />
                  <button
                    type="button"
                    aria-pressed={showPassword}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-controls={passwordId}
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute right-0 inline-flex h-11 w-11 items-center justify-center rounded-lg text-on-surface-muted transition-colors duration-100 hover:text-on-surface"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {error ? (
                <p
                  role="alert"
                  className="rounded-lg border border-outline bg-surface-container px-3.5 py-2.5 font-body text-[13px] leading-5 text-on-surface"
                >
                  {error}
                </p>
              ) : null}
              {status ? (
                <p
                  role="status"
                  className="rounded-lg border border-outline-subtle bg-surface-container-low px-3.5 py-2.5 font-body text-[13px] leading-5 text-on-surface-variant"
                >
                  {status}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={submitting}
                className="mt-1 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-5 py-3 font-body text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? 'Working…' : tab === 'claim' ? 'Claim owner account' : 'Sign in'}
              </button>
            </form>
          </div>
        </section>

        <footer className="flex items-center justify-center">
          <Link
            href="/privacy"
            className="inline-flex min-h-11 items-center rounded-full px-3 font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface"
          >
            Privacy policy
          </Link>
        </footer>
      </div>
    </main>
  );
}
