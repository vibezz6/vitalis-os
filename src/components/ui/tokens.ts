/** Shared Monochrome Obsidian class tokens. Color is reserved for biological data. */

export const FOCUS_CLASS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-surface';

export const PRESS_CLASS =
  'obsidian-press active:scale-[0.985] motion-reduce:active:scale-100';

export const CARD_CLASS =
  'rounded-2xl border border-outline-subtle bg-surface p-5 sm:p-6 flex flex-col gap-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] [container-type:inline-size]';

export const PANEL_CLASS = CARD_CLASS;

export const INSET_CLASS =
  'rounded-xl border border-outline-subtle bg-surface-container-low';

export const HAIRLINE_CLASS = 'border-outline-subtle';

export const TITLE_CLASS =
  'font-body text-[16px] font-semibold leading-6 text-on-surface text-balance';

export const HEADLINE_MD_CLASS =
  'font-headline text-[20px] leading-6 text-on-surface text-balance';

export const MONO_CLASS =
  'font-mono text-[12px] leading-4 text-on-surface-muted tabular-nums';

export const METRIC_TILE_CLASS =
  'flex min-w-0 flex-col gap-0.5 rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-2';

export const INPUT_CLASS = `min-h-11 w-full min-w-0 rounded-lg border border-outline-subtle bg-surface-container-lowest px-3.5 py-2 font-body text-[16px] text-on-surface placeholder:text-on-surface-muted/70 transition-[border-color] duration-100 ease-out focus:border-outline sm:text-[14px] ${FOCUS_CLASS}`;

export const PRIMARY_PILL_CLASS = `inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-4 text-[14px] font-medium text-on-primary transition-[opacity,transform] duration-100 ease-out hover:opacity-90 active:scale-[0.985] motion-reduce:active:scale-100 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;

export const SECONDARY_PILL_CLASS = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-outline-subtle bg-surface-container-low px-4 text-[13px] font-medium text-on-surface transition-[border-color,background-color,transform] duration-100 ease-out hover:border-outline hover:bg-surface-container-high active:scale-[0.985] motion-reduce:active:scale-100 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_CLASS}`;

export const QUIET_PILL_CLASS = `inline-flex min-h-11 items-center justify-center rounded-full px-3 font-body text-[13px] text-on-surface-muted transition-[color,transform] duration-100 ease-out hover:text-on-surface active:scale-[0.985] motion-reduce:active:scale-100 disabled:opacity-50 ${FOCUS_CLASS}`;

export const SEGMENTED_WRAP_CLASS =
  'inline-flex items-center gap-0.5 rounded-full border border-outline-subtle bg-surface-container-low p-0.5';

export const KEYCAP_CLASS =
  'inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-outline-subtle bg-surface-container-low px-1.5 font-mono text-[11px] leading-none text-on-surface tabular-nums shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]';

export const HAIRLINE_TABLE_HEAD_CLASS =
  'border-b border-outline-subtle font-mono text-[11px] uppercase tracking-[0.06em] text-on-surface-muted';

export const HAIRLINE_TABLE_ROW_CLASS =
  'border-b border-outline-subtle/70 transition-colors duration-100 hover:bg-surface-container-low/60';

export const OLED_PANEL_CLASS =
  'rounded-2xl border border-outline-subtle/70 bg-void p-5 sm:p-6 flex flex-col gap-4';
