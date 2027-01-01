'use client';

import Link from 'next/link';
import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { useOSActions } from '@/components/OSProvider';
import {
  BTN_BASE,
  CARD,
  CARD_TITLE,
  FOCUS,
  errorText,
} from '@/features/settings/settingsShared';

export function AccountCard({ email }: { email: string }) {
  const { signOut } = useOSActions();
  const [signingOut, setSigningOut] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function handleSignOut() {
    setSigningOut(true);
    setFailure(null);
    try {
      await signOut();
    } catch (err) {
      setFailure(errorText(err, 'Unable to sign out.'));
      setSigningOut(false);
    }
  }

  return (
    <section id="account" aria-labelledby="account-title" className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="account-title" className={CARD_TITLE}>
            Account
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <span className="break-all font-mono text-[12px] leading-4 text-on-surface-muted">
              {email || 'Signed in'}
            </span>
            <span className="text-on-surface-muted" aria-hidden="true">
              ·
            </span>
            <Link
              href="/privacy"
              className={`rounded font-body text-[13px] leading-5 text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS}`}
            >
              Privacy policy
            </Link>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={signingOut}
          className={`${BTN_BASE} ml-auto border border-outline bg-surface-container-low hover:bg-surface-container text-on-surface`}
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
      {failure ? (
        <p role="alert" className="font-body text-[13px] text-on-surface">
          {failure}
        </p>
      ) : null}
    </section>
  );
}

