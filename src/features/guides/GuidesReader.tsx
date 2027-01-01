'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Expand, Sparkles } from 'lucide-react';
import {
  GUIDE_CHAPTERS,
  guideAssetUrl,
  type GuideChapter,
  type GuideFigure,
} from '@/lib/guides/content';
import { GuideLightbox } from '@/features/guides/GuideLightbox';
import { ShortcutsTable } from '@/features/guides/ShortcutsTable';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';

type FilterId = 'all' | GuideChapter['id'];

function figureFrameClass(layout: GuideFigure['layout']): string {
  switch (layout) {
    case 'menubar':
      return 'flex min-h-[120px] items-center justify-center bg-surface-container-lowest/90 p-5';
    case 'popover':
      return 'flex min-h-[240px] items-center justify-center bg-surface-container-lowest/90 p-4';
    case 'compact':
      return 'flex min-h-[200px] items-center justify-center bg-surface-container-lowest/90 p-4';
    default:
      return 'bg-surface-container-lowest/90 p-2';
  }
}

function figureImgClass(layout: GuideFigure['layout']): string {
  switch (layout) {
    case 'menubar':
      return 'max-h-[64px] w-auto max-w-full rounded-lg border border-outline-subtle object-contain';
    case 'popover':
      return 'max-h-[340px] w-auto max-w-full rounded-lg object-contain';
    case 'compact':
      return 'max-h-[280px] w-auto max-w-full rounded-lg border border-outline-subtle object-contain';
    default:
      return 'aspect-[16/10] w-full rounded-lg object-cover object-top';
  }
}

export function GuidesReader() {
  const [filter, setFilter] = useState<FilterId>('all');
  const [lightboxFigure, setLightboxFigure] = useState<GuideFigure | null>(null);

  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    const target = document.getElementById(hash);
    if (target) {
      window.requestAnimationFrame(() => {
        target.scrollIntoView({ block: 'start' });
      });
    }
  }, []);

  const visibleChapters =
    filter === 'all'
      ? GUIDE_CHAPTERS
      : GUIDE_CHAPTERS.filter((chapter) => chapter.id === filter);

  return (
    <div className="flex flex-col gap-8 pt-2 pb-12">
      <header className="flex flex-col gap-4 border-b border-outline-subtle pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/settings#guides"
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border border-outline-subtle bg-surface px-3.5 py-1.5 font-body text-[12px] font-medium text-on-surface-muted transition-colors hover:border-outline hover:text-on-surface ${FOCUS}`}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Settings</span>
          </Link>
          <span className="font-mono text-[11px] uppercase tracking-wider text-on-surface-muted">
            Web · Native Mac · Menu Bar
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <h1 className="font-headline text-[30px] leading-[36px] text-on-surface">
            MalexOS Guides
          </h1>
          <p className="max-w-2xl font-body text-[14px] leading-6 text-on-surface-muted">
            Plain-English walkthroughs and real screenshots of your daily loop — from morning WHOOP readiness and Lock-In blocks to the macOS menu bar, Spotlight HUD, Charts, and Simple Mode. Tap any screenshot to zoom in.
          </p>
        </div>

        <nav aria-label="Guide chapters" className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() => setFilter('all')}
            aria-pressed={filter === 'all'}
            className={`inline-flex min-h-10 items-center rounded-full border px-4 py-1.5 font-body text-[13px] font-medium transition-colors duration-100 ${FOCUS} ${
              filter === 'all'
                ? 'border-primary bg-primary text-on-primary'
                : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
            }`}
          >
            All chapters
          </button>
          {GUIDE_CHAPTERS.map((chapter) => {
            const active = filter === chapter.id;
            return (
              <button
                key={chapter.id}
                type="button"
                onClick={() => setFilter(chapter.id)}
                aria-pressed={active}
                className={`inline-flex min-h-10 items-center rounded-full border px-4 py-1.5 font-body text-[13px] font-medium transition-colors duration-100 ${FOCUS} ${
                  active
                    ? 'border-primary bg-primary text-on-primary'
                    : 'border-outline-subtle bg-surface text-on-surface-muted hover:border-outline hover:text-on-surface'
                }`}
              >
                {chapter.shortLabel}
              </button>
            );
          })}
        </nav>
      </header>

      <div className="flex flex-col gap-10">
        {visibleChapters.map((chapter) => (
          <section
            key={chapter.id}
            id={chapter.id}
            aria-labelledby={`chapter-${chapter.id}`}
            className="flex scroll-mt-24 flex-col gap-6 rounded-2xl border border-outline-subtle bg-surface p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] sm:p-7"
          >
            <header className="flex flex-col gap-1.5">
              <span className="font-mono text-[11px] uppercase tracking-wider text-on-surface-muted">
                {chapter.eyebrow}
              </span>
              <h2
                id={`chapter-${chapter.id}`}
                className="font-headline text-[22px] leading-7 text-on-surface"
              >
                {chapter.title}
              </h2>
              <p className="max-w-3xl font-body text-[14px] leading-6 text-on-surface-muted">
                {chapter.summary}
              </p>
            </header>

            <div className="rounded-xl border border-outline-subtle bg-surface-container-low/70 p-4 sm:p-5">
              <div className="mb-3 flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-recovery-green" aria-hidden="true" />
                <h3 className="font-body text-[13px] font-medium text-on-surface">
                  {chapter.example.title}
                </h3>
              </div>
              <ol className="flex flex-col gap-2.5 pl-1">
                {chapter.example.steps.map((step, index) => (
                  <li key={step} className="flex items-start gap-3 font-body text-[13px] leading-5 text-on-surface-variant">
                    <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-outline-subtle bg-surface font-mono text-[11px] text-on-surface-muted tabular-nums">
                      {index + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            {chapter.figures.length > 0 ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {chapter.figures.map((fig) => (
                  <figure
                    key={fig.slug}
                    className={`group flex flex-col overflow-hidden rounded-xl border border-outline-subtle bg-surface-container-low/50 ${
                      fig.layout === 'wide' && chapter.figures.length === 1 ? 'md:col-span-2' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setLightboxFigure(fig)}
                      aria-label={`Zoom screenshot: ${fig.title}`}
                      className={`relative w-full cursor-zoom-in text-left transition-opacity hover:opacity-95 ${figureFrameClass(fig.layout)} ${FOCUS}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={guideAssetUrl(fig.slug)}
                        alt={fig.alt}
                        loading="lazy"
                        className={figureImgClass(fig.layout)}
                      />
                      <span
                        aria-hidden="true"
                        className="absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-full border border-outline-subtle bg-surface/90 px-2.5 py-1 font-mono text-[11px] text-on-surface-variant opacity-80 transition-opacity group-hover:opacity-100"
                      >
                        <Expand className="h-3 w-3" />
                        Zoom
                      </span>
                    </button>
                    <figcaption className="flex flex-col gap-1 border-t border-outline-subtle/70 px-4 py-3">
                      <span className="font-body text-[13px] font-medium text-on-surface">
                        {fig.title}
                      </span>
                      <span className="font-body text-[12px] leading-4 text-on-surface-muted">
                        {fig.caption}
                      </span>
                    </figcaption>
                  </figure>
                ))}
              </div>
            ) : null}

            {chapter.id === 'shortcuts' ? <ShortcutsTable /> : null}

            {chapter.tips.length > 0 ? (
              <ul className="flex flex-col gap-2 border-t border-outline-subtle/70 pt-4">
                {chapter.tips.map((tip) => (
                  <li
                    key={tip}
                    className="flex items-start gap-2.5 font-body text-[13px] leading-5 text-on-surface-muted"
                  >
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-on-surface-muted"
                      aria-hidden="true"
                    />
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
      </div>

      <GuideLightbox figure={lightboxFigure} onClose={() => setLightboxFigure(null)} />
    </div>
  );
}
