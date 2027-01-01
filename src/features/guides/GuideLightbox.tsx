'use client';

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { guideAssetUrl, type GuideFigure } from '@/lib/guides/content';

interface GuideLightboxProps {
  figure: GuideFigure | null;
  onClose: () => void;
}

export function GuideLightbox({ figure, onClose }: GuideLightboxProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (figure) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [figure]);

  // Safari fallback for light-dismiss when native `closedby="any"` is unavailable.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof HTMLDialogElement === 'undefined') return;
    if ('closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="guide-lightbox-title"
      onClose={() => {
        if (dialogRef.current) {
          dialogRef.current.returnValue = '';
        }
        onClose();
      }}
      className="m-auto w-[min(94vw,1120px)] max-h-[90vh] rounded-2xl border border-outline bg-surface p-0 text-on-surface shadow-2xl backdrop:bg-black/80 backdrop:backdrop-blur-xs"
    >
      {figure ? (
        <div className="flex max-h-[90vh] flex-col">
          <header className="flex items-center justify-between gap-4 border-b border-outline-subtle px-5 py-4">
            <div className="min-w-0">
              <h1
                id="guide-lightbox-title"
                className="truncate font-headline text-[18px] leading-6 text-on-surface"
              >
                {figure.title}
              </h1>
              <p className="mt-0.5 font-body text-[13px] leading-5 text-on-surface-muted">
                {figure.caption}
              </p>
            </div>
            <form method="dialog" className="shrink-0">
              <button
                type="submit"
                autoFocus
                aria-label="Close enlarged screenshot"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-outline-subtle bg-surface-container-low text-on-surface-variant transition-colors hover:border-outline hover:bg-surface-container-high hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
          </header>

          <div className="flex flex-1 items-center justify-center overflow-auto bg-surface-container-lowest/90 p-4 sm:p-6">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={guideAssetUrl(figure.slug)}
              alt={figure.alt}
              className="max-h-[72vh] w-auto max-w-full rounded-xl border border-outline-subtle object-contain"
            />
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
