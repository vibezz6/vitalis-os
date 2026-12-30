'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, type KeyboardEvent, type SubmitEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

type AuthMode = 'signin' | 'reset' | 'claim';

interface SetupResponse {
  allowed?: boolean;
  error?: string;
}

interface AuthErrorLike {
  message?: string;
  code?: string;
  status?: number;
}

const FOCUS_CLASS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT_CLASS = `min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 py-2.5 font-body text-[16px] text-on-surface transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const LABEL_CLASS = 'font-body text-[12px] font-medium text-on-surface-muted';

function handleImeSafeEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

function safeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/';
  if (Array.from(raw).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return '/';
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return '/';
    const path = url.pathname;
    if (path.startsWith('//') || path === '/login' || path.startsWith('/login/')) return '/';
    if (path === '/api' || path.startsWith('/api/') || path.startsWith('/auth/')) return '/';
    return `${path}${url.search}${url.hash}`;
  } catch {
    return '/';
  }
}

function translateAuthError(err: AuthErrorLike): string {
  const code = err.code ?? '';
  const message = (err.message ?? '').toLowerCase();

  if (code === 'invalid_credentials' || message.includes('invalid login credentials')) {
    return 'That email and password do not match. Check both and try again.';
  }
  if (code === 'email_not_confirmed' || message.includes('email not confirmed')) {
    return 'This email has not been confirmed yet. Open the link in your inbox, then sign in.';
  }
  if (
    err.status === 429 ||
    code.startsWith('over_') ||
    message.includes('rate limit') ||
    message.includes('too many requests') ||
    message.includes('for security purposes')
  ) {
    return 'Too many attempts in a short time. Wait a minute, then try again.';
  }
  if (code === 'user_already_exists' || code === 'email_exists' || message.includes('already registered')) {
    return 'That owner account already exists. Go back to sign in.';
  }
  if (code === 'weak_password' || message.includes('password should')) {
    return 'Choose a stronger password with at least 8 characters.';
  }
  if (code === 'email_address_invalid' || code === 'validation_failed') {
    return 'Check that the email address is entered correctly.';
  }
  if (code === 'signup_disabled' || message.includes('signups not allowed')) {
    return 'New owner accounts cannot be created for this workspace.';
  }
  if (message.includes('fetch') || message.includes('network')) {
    return 'Could not reach the sign-in service. Check your connection and try again.';
  }
  return 'Sign-in could not be completed. Try again in a moment.';
}

export default function LoginPage() {
  const router = useRouter();
  const emailId = useId();
  const passwordId = useId();
  const confirmId = useId();
  const titleId = useId();
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const isClaim = mode === 'claim';
  const isReset = mode === 'reset';
  const busy = submitting || redirecting;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const errParam = params.get('error');
    const modeParam = params.get('mode');
    if (!errParam && modeParam !== 'reset') return;

    const timer = window.setTimeout(() => {
      if (modeParam === 'reset') setMode('reset');
      if (errParam === 'unauthorized_account') {
        setError('This MalexOS instance is locked to its owner account.');
      } else if (errParam === 'reset_link_expired') {
        setMode('reset');
        setError('That reset link has expired or was already used. Send a fresh link below.');
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const switchMode = (next: AuthMode) => {
    if (busy) return;
    setMode(next);
    setError(null);
    setStatus(null);
    setShowPassword(false);
    setPassword('');
    setConfirmPassword('');
  };

  const redirectIntoApp = () => {
    setRedirecting(true);
    const destination = safeNextPath(new URLSearchParams(window.location.search).get('next'));
    router.push(destination);
    router.refresh();
  };

  const handleSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setStatus(null);

    if (isClaim) {
      if (password.length < 8) {
        setError('Use a password with at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('The two passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    const cleanEmail = email.trim();

    try {
      const supabase = createClient();

      if (isReset) {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
          redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
        });
        if (resetError) {
          setError(translateAuthError(resetError));
          return;
        }
        setStatus('If that email matches your account, a reset link is on the way. Check your inbox and spam folder.');
        return;
      }

      if (isClaim) {
        const setupRes = await fetch('/api/auth/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail }),
        });
        const setupJson = (await setupRes.json().catch(() => ({}))) as SetupResponse;
        if (!setupRes.ok || !setupJson.allowed) {
          setError(setupJson.error || 'This email is not allowed to claim the owner account.');
          return;
        }

        const { data, error: signUpError } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
        });
        if (signUpError) {
          setError(translateAuthError(signUpError));
          return;
        }

        if (data.session) {
          redirectIntoApp();
          return;
        }

        if (data.user && data.user.identities && data.user.identities.length === 0) {
          setError('That owner account already exists. Go back to sign in.');
          return;
        }

        setPassword('');
        setConfirmPassword('');
        setStatus('Owner account created. Check your email to verify access, then sign in.');
        return;
      }

      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (signInError) {
        setError(translateAuthError(signInError));
        return;
      }
      redirectIntoApp();
    } catch (err) {
      setError(translateAuthError(err instanceof Error ? err : {}));
    } finally {
      setSubmitting(false);
    }
  };

  const submitLabel = redirecting
    ? 'Opening MalexOS…'
    : submitting
      ? isReset
        ? 'Sending reset link…'
        : isClaim
          ? 'Setting up…'
          : 'Signing in…'
      : isReset
        ? 'Send reset link'
        : isClaim
          ? 'Claim owner account'
          : 'Sign in';

  return (
    <main className="relative flex min-h-dvh w-full flex-col items-center justify-center overflow-hidden bg-background px-6 py-12 font-body text-on-surface">
      <div aria-hidden="true" className="recovery-aura-neutral pointer-events-none absolute inset-0" />
      <div className="relative z-10 flex w-full max-w-[420px] flex-col items-center gap-8">
        <header className="flex flex-col items-center gap-2 text-center">
          <div className="flex items-center gap-2.5">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-on-surface" aria-hidden="true" />
            <h1 className="font-display text-[36px] leading-[42px] text-on-surface sm:text-[48px] sm:leading-[54px]">
              Welcome, Alex
            </h1>
          </div>
          <p className="font-body text-[14px] text-on-surface-muted text-pretty">Private biometric workspace</p>
        </header>

        <section
          aria-labelledby={titleId}
          className="flex w-full flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface/85 p-6 sm:p-8"
        >
          <h2 id={titleId} className="font-body text-[16px] font-semibold text-on-surface">
            {isReset ? 'Reset password' : isClaim ? 'Claim owner account' : 'Sign in'}
          </h2>

          <form className="flex flex-col gap-4" onSubmit={(event) => void handleSubmit(event)} aria-busy={busy}>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={emailId} className={LABEL_CLASS}>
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

            {!isReset ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={passwordId} className={LABEL_CLASS}>
                  Password
                </label>
                {!isClaim ? (
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    disabled={busy}
                    className={`rounded font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`}
                  >
                    Forgot password?
                  </button>
                ) : null}
              </div>
              <div className="relative flex items-center">
                <input
                  id={passwordId}
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isClaim ? 'new-password' : 'current-password'}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  minLength={isClaim ? 8 : undefined}
                  aria-describedby={isClaim ? `${passwordId}-hint` : undefined}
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
                  className={`absolute right-0 inline-flex h-11 w-11 items-center justify-center rounded-lg text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {isClaim ? (
                <p id={`${passwordId}-hint`} className="font-body text-[12px] text-on-surface-muted">
                  At least 8 characters.
                </p>
              ) : null}
            </div>
            ) : null}

            {isClaim ? (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={confirmId} className={LABEL_CLASS}>
                  Confirm password
                </label>
                <input
                  id={confirmId}
                  name="confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  minLength={8}
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  onKeyDown={handleImeSafeEnter}
                  className={`${INPUT_CLASS} px-3.5`}
                />
              </div>
            ) : null}

            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-outline-subtle bg-surface-container px-3.5 py-2.5 font-body text-[13px] leading-5 text-on-surface"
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
              disabled={busy}
              className={`mt-1 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 py-3 font-body text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS_CLASS}`}
            >
              {submitLabel}
            </button>
          </form>

          <div className="flex justify-center border-t border-outline-subtle pt-4">
            <button
              type="button"
              onClick={() => switchMode(isClaim || isReset ? 'signin' : 'claim')}
              disabled={busy}
              className={`inline-flex min-h-10 items-center rounded-full px-3 text-center font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`}
            >
              {isClaim || isReset ? 'Back to sign in' : 'First time setting up? Claim owner account'}
            </button>
          </div>
        </section>

        <footer className="flex items-center justify-center">
          <Link
            href="/privacy"
            className={`inline-flex min-h-11 items-center rounded-full px-3 font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
          >
            Privacy policy
          </Link>
        </footer>
      </div>
    </main>
  );
}
