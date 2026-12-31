/** Shared Monochrome Obsidian class tokens. Color is reserved for biological data. */

export const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';

export const PANEL_CLASS =
  'rounded-2xl border border-outline-subtle bg-surface p-4';

export const INPUT_CLASS = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest/80 px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-colors duration-100 focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;

export const PRIMARY_PILL_CLASS = `inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-opacity duration-100 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;

export const SECONDARY_PILL_CLASS = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-outline-subtle bg-surface-container-low px-4 text-[13px] font-medium text-on-surface transition-colors duration-100 hover:border-outline hover:bg-surface-container-high disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;

export const QUIET_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full px-3 font-body text-[13px] text-on-surface-muted transition-colors duration-100 hover:text-on-surface disabled:opacity-50 ${FOCUS_CLASS}`;
