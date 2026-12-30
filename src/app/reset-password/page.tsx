'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';
const INPUT_CLASS = `min-h-11 w-full rounded-lg border border-outline-subtle bg-surface-container-lowest/80 py-2.5 font-body text-[16px] text-on-surface transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;
const LABEL_CLASS = 'font-body text-[12px] font-medium text-on-surface-muted';

function handleImeSafeEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

export default function ResetPasswordPage() {
  const router = useRouter();
  const passwordId = useId();
  const confirmId = useId();
  const titleId = useId();

  const [checking, setChecking] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [userEmail, setUserEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    let mounted = true;

    async function checkSession() {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!mounted) return;
      if (user) {
        setHasSession(true);
        setUserEmail(user.email ?? '');
      }
      setChecking(false);
    }

    void checkSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (
        (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') &&
        session?.user
      ) {
        setHasSession(true);
        setUserEmail(session.user.email ?? '');
        setChecking(false);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    setStatus(null);

    if (password.length < 8) {
      setError('Choose a password with at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The two passwords do not match.');
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setError(updateError.message || 'Could not update your password. Request a new link and try again.');
        return;
      }
      setPassword('');
      setConfirmPassword('');
      setStatus('Password updated. Opening MalexOS…');
      window.setTimeout(() => {
        router.push('/');
        router.refresh();
      }, 600);
    } catch {
      setError('Could not reach the auth service. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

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
          <p className="font-body text-[14px] text-on-surface-muted text-pretty">Reset your password</p>
        </header>

        <section
          aria-labelledby={titleId}
          className="flex w-full flex-col gap-5 rounded-2xl border border-outline-subtle bg-surface/85 p-6 sm:p-8"
        >
          <h2 id={titleId} className="font-body text-[16px] font-semibold text-on-surface">
            Set a new password
          </h2>

          {checking ? (
            <p role="status" className="font-body text-[14px] text-on-surface-muted">
              Verifying your reset link…
            </p>
          ) : !hasSession ? (
            <div className="flex flex-col gap-4">
              <p className="font-body text-[14px] leading-6 text-on-surface-variant">
                This password reset link is missing or has expired. Request a fresh link from sign-in.
              </p>
              <Link
                href="/login?mode=reset"
                className={`inline-flex min-h-11 w-full items-center justify-center rounded-full bg-primary px-5 py-3 font-body text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 ${FOCUS_CLASS}`}
              >
                Request a new reset link
              </Link>
              <Link
                href="/login"
                className={`inline-flex min-h-10 items-center justify-center rounded-full px-3 font-body text-[12px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
              >
                Back to sign in
              </Link>
            </div>
          ) : (
            <form className="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)} aria-busy={saving}>
              {userEmail ? (
                <input
                  type="email"
                  name="username"
                  autoComplete="username"
                  value={userEmail}
                  readOnly
                  tabIndex={-1}
                  aria-hidden="true"
                  className="sr-only"
                />
              ) : null}

              <div className="flex flex-col gap-1.5">
                <label htmlFor={passwordId} className={LABEL_CLASS}>
                  New password
                </label>
                <div className="relative flex items-center">
                  <input
                    id={passwordId}
                    name="new-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    minLength={8}
                    aria-describedby={`${passwordId}-hint`}
                    required
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      if (error) setError(null);
                    }}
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
                <p id={`${passwordId}-hint`} className="font-body text-[12px] text-on-surface-muted">
                  At least 8 characters.
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor={confirmId} className={LABEL_CLASS}>
                  Confirm new password
                </label>
                <input
                  id={confirmId}
                  name="confirm-new-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  minLength={8}
                  required
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    if (error) setError(null);
                  }}
                  onKeyDown={handleImeSafeEnter}
                  className={`${INPUT_CLASS} px-3.5`}
                />
              </div>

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
                disabled={saving}
                className={`mt-1 inline-flex min-h-11 w-full items-center justify-center rounded-full bg-primary px-5 py-3 font-body text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS_CLASS}`}
              >
                {saving ? 'Updating password…' : 'Update password'}
              </button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
