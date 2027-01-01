'use client';

import { KEYBOARD_SHORTCUTS } from '@/lib/guides/content';

export function ShortcutsTable() {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-labelledby="shortcuts-table-caption"
      className="overflow-x-auto rounded-xl border border-outline-subtle bg-surface-container-lowest/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface"
    >
      <table className="w-full min-w-[540px] border-separate border-spacing-0 text-left">
        <caption
          id="shortcuts-table-caption"
          className="sr-only"
        >
          Complete MalexOS Mac and Web keyboard shortcuts reference
        </caption>
        <thead>
          <tr className="border-b border-outline-subtle bg-surface-container-low/80">
            <th
              scope="col"
              className="sticky top-0 z-10 border-b border-outline-subtle px-4 py-3 font-mono text-[11px] uppercase tracking-wider text-on-surface-muted"
            >
              Shortcut
            </th>
            <th
              scope="col"
              className="sticky top-0 z-10 border-b border-outline-subtle px-4 py-3 font-mono text-[11px] uppercase tracking-wider text-on-surface-muted"
            >
              Surface
            </th>
            <th
              scope="col"
              className="sticky top-0 z-10 border-b border-outline-subtle px-4 py-3 font-mono text-[11px] uppercase tracking-wider text-on-surface-muted"
            >
              Action
            </th>
            <th
              scope="col"
              className="sticky top-0 z-10 border-b border-outline-subtle px-4 py-3 font-mono text-[11px] uppercase tracking-wider text-on-surface-muted"
            >
              When to use it
            </th>
          </tr>
        </thead>
        <tbody>
          {KEYBOARD_SHORTCUTS.map((row, idx) => (
            <tr
              key={`${row.surface}-${row.keys}`}
              className={idx < KEYBOARD_SHORTCUTS.length - 1 ? 'border-b border-outline-subtle/60' : ''}
            >
              <th
                scope="row"
                className="whitespace-nowrap border-b border-outline-subtle/50 px-4 py-3 font-mono text-[12px] font-medium text-on-surface"
              >
                <kbd className="inline-flex items-center rounded-md border border-outline-subtle bg-surface-container-low px-2 py-0.5 font-mono text-[12px] text-on-surface">
                  {row.keys}
                </kbd>
              </th>
              <td className="whitespace-nowrap border-b border-outline-subtle/50 px-4 py-3 font-mono text-[11px] text-on-surface-muted">
                {row.surface}
              </td>
              <td className="border-b border-outline-subtle/50 px-4 py-3 font-body text-[13px] font-medium text-on-surface">
                {row.action}
              </td>
              <td className="border-b border-outline-subtle/50 px-4 py-3 font-body text-[13px] leading-5 text-on-surface-muted">
                {row.whenToUse}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
