'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { FOCUS_CLASS } from '@/components/ui/tokens';

export type OverflowMenuItem = {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  tone?: 'default' | 'quiet';
};

function enabledIndexes(items: OverflowMenuItem[]): number[] {
  const indexes: number[] = [];
  for (let i = 0; i < items.length; i += 1) {
    if (!items[i]?.disabled) indexes.push(i);
  }
  return indexes;
}

export function OverflowMenu({
  triggerLabel,
  items,
  align = 'right',
}: {
  triggerLabel: string;
  items: OverflowMenuItem[];
  align?: 'left' | 'right';
}) {
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  function closeMenu(restoreFocus: boolean) {
    setOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }

  function openMenu(preferLast = false) {
    const enabled = enabledIndexes(items);
    if (enabled.length === 0) return;
    const nextIndex = preferLast ? (enabled[enabled.length - 1] ?? 0) : (enabled[0] ?? 0);
    setActiveIndex(nextIndex);
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      itemRefs.current[activeIndex]?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  function moveActive(direction: 1 | -1) {
    const enabled = enabledIndexes(items);
    if (enabled.length === 0) return;
    const currentPos = enabled.indexOf(activeIndex);
    const from = currentPos === -1 ? 0 : currentPos;
    const nextPos = (from + direction + enabled.length) % enabled.length;
    setActiveIndex(enabled[nextPos] ?? enabled[0] ?? 0);
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      openMenu(false);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu(true);
    }
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveActive(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveActive(-1);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      const first = enabledIndexes(items)[0];
      if (first != null) setActiveIndex(first);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      const enabled = enabledIndexes(items);
      const last = enabled[enabled.length - 1];
      if (last != null) setActiveIndex(last);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (event.key === 'Tab') {
      closeMenu(false);
    }
  }

  return (
    <div className="relative inline-flex">
      <button
        ref={triggerRef}
        type="button"
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          if (open) closeMenu(true);
          else openMenu(false);
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`inline-flex h-11 w-11 items-center justify-center rounded-full border border-outline-subtle bg-surface text-[18px] leading-none text-on-surface-muted shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-[border-color,color,transform] duration-100 hover:border-outline hover:text-on-surface active:scale-[0.985] motion-reduce:active:scale-100 ${FOCUS_CLASS}`}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={triggerLabel}
          onKeyDown={handleMenuKeyDown}
          className={`absolute top-[calc(100%+0.35rem)] z-40 min-w-[11rem] rounded-2xl border border-outline-subtle bg-surface p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] ${
            align === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          {items.map((item, index) => {
            const quiet = item.tone === 'quiet';
            return (
              <button
                key={item.id}
                ref={(node) => {
                  itemRefs.current[index] = node;
                }}
                type="button"
                role="menuitem"
                tabIndex={index === activeIndex ? 0 : -1}
                disabled={item.disabled}
                aria-disabled={item.disabled || undefined}
                onMouseEnter={() => {
                  if (!item.disabled) setActiveIndex(index);
                }}
                onClick={() => {
                  if (item.disabled) return;
                  item.onSelect();
                  closeMenu(true);
                }}
                className={`flex min-h-11 w-full items-center rounded-xl px-3 text-left font-body text-[13px] transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_CLASS} ${
                  index === activeIndex
                    ? quiet
                      ? 'bg-surface-container-high text-on-surface'
                      : 'bg-surface-container-high text-on-surface'
                    : quiet
                      ? 'text-on-surface-muted hover:bg-surface-container-high hover:text-on-surface'
                      : 'text-on-surface hover:bg-surface-container-high'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
