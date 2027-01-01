'use client';

import Link from 'next/link';
import { ArrowRight, BookOpen } from 'lucide-react';
import { GUIDE_CHAPTERS } from '@/lib/guides/content';
import {
  BTN_PRIMARY,
  CARD_DESC,
  CARD_FOOTER,
  CARD_TITLE,
  FOCUS,
  SECTION_CARD,
} from '@/features/settings/settingsShared';

export function GuidesSettingsCard() {
  return (
    <section id="guides" aria-labelledby="guides-heading" className={SECTION_CARD}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-on-surface-muted" aria-hidden="true" />
            <h2 id="guides-heading" className={CARD_TITLE}>
              Guides &amp; Walkthroughs
            </h2>
          </div>
          <p className={CARD_DESC}>
            Visual walkthroughs of your daily loop — Home, Lock-In Studio, Mac Menu Bar, Charts, Simple Mode, and every keyboard shortcut.
          </p>
        </div>

        <Link href="/guides" className={BTN_PRIMARY}>
          <span>See Guides</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </header>

      <div className="flex flex-wrap gap-2" aria-label="Quick chapter jump links">
        {GUIDE_CHAPTERS.map((chapter) => (
          <Link
            key={chapter.id}
            href={`/guides#${chapter.id}`}
            className={`inline-flex min-h-9 items-center rounded-full border border-outline-subtle bg-surface-container-low/70 px-3.5 py-1.5 font-body text-[12px] leading-4 font-medium text-on-surface-variant transition-colors duration-100 hover:border-outline hover:bg-surface-container-high hover:text-on-surface ${FOCUS}`}
          >
            {chapter.shortLabel}
          </Link>
        ))}
      </div>

      <footer className={CARD_FOOTER}>
        <p className="font-body text-[12px] leading-4 text-on-surface-muted">
          6 chapters · real Web &amp; macOS screenshots · private to your signed-in session
        </p>
        <Link
          href="/guides#shortcuts"
          className={`font-body text-[12px] font-medium text-on-surface-variant underline-offset-4 hover:text-on-surface hover:underline ${FOCUS}`}
        >
          Shortcut cheat sheet →
        </Link>
      </footer>
    </section>
  );
}
