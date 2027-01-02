import { formatDateInTimeZone } from '@/lib/format';

export type CognitiveLoadLevel = 'deep' | 'medium' | 'shallow';

export interface ParsedTaskToken {
  id: string;
  kind: 'project' | 'context' | 'energy' | 'priority' | 'estimate' | 'date' | 'recurrence';
  raw: string;
  label: string;
  start: number;
  end: number;
}

export interface ParsedTaskInput {
  raw: string;
  cleanTitle: string;
  project: string | null;
  contexts: string[];
  cognitiveLoad: CognitiveLoadLevel | null;
  prioritySlot: 1 | 2 | 3 | null;
  estimateMin: number | null;
  dueDate: string | null; // YYYY-MM-DD
  scheduledDate: string | null; // YYYY-MM-DD
  recurRule: 'weekly' | null;
  recurWeekday: number | null; // 0..6 (Sun..Sat)
  recurrenceRaw: string | null;
  recurrenceAfterComplete: boolean;
  tags: string[];
  tokens: ParsedTaskToken[];
}

const WEEKDAY_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

type ChronoEnModule = typeof import('chrono-node/en');
let chronoModuleCache: ChronoEnModule | null = null;
let chronoPromise: Promise<ChronoEnModule> | null = null;

export function preloadTaskDateParser(): Promise<ChronoEnModule> {
  if (chronoModuleCache) return Promise.resolve(chronoModuleCache);
  if (!chronoPromise) {
    chronoPromise = import('chrono-node/en').then((mod) => {
      chronoModuleCache = mod;
      return mod;
    });
  }
  return chronoPromise;
}

function toLocalDayDate(date: Date, timeZone?: string): string {
  if (timeZone) return formatDateInTimeZone(date, timeZone);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function weekdayFromDayDate(dayDate: string): number {
  return new Date(`${dayDate}T12:00:00Z`).getUTCDay();
}

function parseTokensStage(
  input: string,
  dismissedIds: ReadonlySet<string>,
): {
  remaining: string;
  stripMask: Array<[number, number]>;
  tokens: ParsedTaskToken[];
  project: string | null;
  contexts: string[];
  cognitiveLoad: CognitiveLoadLevel | null;
  prioritySlot: 1 | 2 | 3 | null;
  estimateMin: number | null;
  recurRule: 'weekly' | null;
  recurWeekday: number | null;
  recurrenceRaw: string | null;
  recurrenceAfterComplete: boolean;
} {
  const tokens: ParsedTaskToken[] = [];
  const stripMask: Array<[number, number]> = [];
  let project: string | null = null;
  const contexts: string[] = [];
  let cognitiveLoad: CognitiveLoadLevel | null = null;
  let prioritySlot: 1 | 2 | 3 | null = null;
  let estimateMin: number | null = null;
  let recurRule: 'weekly' | null = null;
  let recurWeekday: number | null = null;
  let recurrenceRaw: string | null = null;
  let recurrenceAfterComplete = false;

  const collect = (
    regex: RegExp,
    kind: ParsedTaskToken['kind'],
    build: (match: RegExpExecArray) => { label: string; apply: () => void } | null,
  ) => {
    for (const match of input.matchAll(regex)) {
      const full = match[0];
      const leadingSpace = full.startsWith(' ') ? 1 : 0;
      const start = (match.index ?? 0) + leadingSpace;
      const raw = full.slice(leadingSpace);
      const id = `${kind}:${raw.toLowerCase()}`;
      if (dismissedIds.has(id)) continue;
      const built = build(match);
      if (!built) continue;
      built.apply();
      tokens.push({ id, kind, raw, label: built.label, start, end: start + raw.length });
      stripMask.push([start, start + raw.length]);
    }
  };

  // #project — requires leading letter & not preceded by / or word char (protects #124 and URLs#hash)
  collect(/(?:^|\s)(?<![/\w])#([a-zA-Z][\w-]{0,30})\b/g, 'project', (m) => {
    const slug = m[1].toLowerCase();
    return {
      label: `#${slug}`,
      apply: () => {
        project ??= slug;
      },
    };
  });

  // @context — negative lookbehind/ahead protects emails (alex@acme.com)
  collect(/(?:^|\s)(?<![\w.@])@([a-zA-Z][\w-]{0,24})\b(?!\.\w)/g, 'context', (m) => {
    const val = m[1].toLowerCase();
    if (val === 'deep' || val === 'medium' || val === 'shallow') {
      return {
        label: `^${val}`,
        apply: () => {
          cognitiveLoad = val;
        },
      };
    }
    return {
      label: `@${val}`,
      apply: () => {
        if (!contexts.includes(val)) contexts.push(val);
      },
    };
  });

  // ^deep | ^medium | ^shallow cognitive energy tag
  collect(/(?:^|\s)\^(deep|medium|shallow)\b/gi, 'energy', (m) => {
    const val = m[1].toLowerCase() as CognitiveLoadLevel;
    return {
      label: `^${val}`,
      apply: () => {
        cognitiveLoad = val;
      },
    };
  });

  // !1 | !2 | !3 (or !p1..3) -> MIT priority slot
  collect(/(?:^|\s)!p?([1-3])\b/gi, 'priority', (m) => {
    const slot = Number(m[1]) as 1 | 2 | 3;
    return {
      label: `MIT #${slot}`,
      apply: () => {
        prioritySlot ??= slot;
      },
    };
  });

  // ~25m | ~1.5h -> estimate_min (clamped 1..720)
  collect(/(?:^|\s)~(\d+(?:\.\d+)?)(m|h)\b/gi, 'estimate', (m) => {
    const num = parseFloat(m[1]);
    if (!Number.isFinite(num) || num <= 0) return null;
    const mins = Math.max(1, Math.min(720, m[2].toLowerCase() === 'h' ? Math.round(num * 60) : Math.round(num)));
    return {
      label: `~${mins}m`,
      apply: () => {
        estimateMin ??= mins;
      },
    };
  });

  // Natural recurrence: every week, every mon/tue..., every! 7 days
  collect(
    /(?:^|\s)(every!?\s+(?:day|weekday|week|month|sunday|sun|monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|\d+\s*(?:days?|weeks?|months?)))\b/gi,
    'recurrence',
    (m) => {
      const phrase = m[1].trim();
      const lower = phrase.toLowerCase();
      const afterComplete = lower.startsWith('every!');
      const rest = lower.replace(/^every!?\s+/, '').trim();
      return {
        label: phrase,
        apply: () => {
          recurrenceRaw ??= phrase;
          recurrenceAfterComplete = afterComplete;
          if (rest === 'week' || rest in WEEKDAY_MAP) {
            recurRule = 'weekly';
            if (rest in WEEKDAY_MAP) {
              recurWeekday = WEEKDAY_MAP[rest];
            }
          }
        },
      };
    },
  );

  const chars = [...input];
  for (const [start, end] of stripMask) {
    for (let i = start; i < end && i < chars.length; i += 1) chars[i] = ' ';
  }

  return {
    remaining: chars.join(''),
    stripMask,
    tokens,
    project,
    contexts,
    cognitiveLoad,
    prioritySlot,
    estimateMin,
    recurRule,
    recurWeekday,
    recurrenceRaw,
    recurrenceAfterComplete,
  };
}

function isLikelyFalseChronoHit(hitText: string): boolean {
  const normalized = hitText.trim().toLowerCase();
  // Reject bare single digits/words like "1" or "may" unless paired with time/preposition
  if (/^\d{1,2}$/.test(normalized)) return true;
  if (normalized === 'may' || normalized === 'march' || normalized === 'now') return true;
  return false;
}

function finalizeResult(
  input: string,
  stage1: ReturnType<typeof parseTokensStage>,
  dueDate: string | null,
  refDate: Date,
  timeZone?: string,
): ParsedTaskInput {
  const chars = [...input];
  for (const [start, end] of stage1.stripMask) {
    for (let i = start; i < end && i < chars.length; i += 1) chars[i] = ' ';
  }
  const cleanTitle = chars.join('').replace(/\s{2,}/g, ' ').trim();

  const tags: string[] = [];
  if (stage1.project) tags.push(stage1.project);
  if (stage1.cognitiveLoad) tags.push(stage1.cognitiveLoad);
  for (const ctx of stage1.contexts) {
    if (!tags.includes(ctx)) tags.push(ctx);
  }

  let recurWeekday = stage1.recurWeekday;
  if (stage1.recurRule === 'weekly' && recurWeekday == null) {
    const anchorDay = dueDate ?? toLocalDayDate(refDate, timeZone);
    recurWeekday = weekdayFromDayDate(anchorDay);
  }

  return {
    raw: input,
    cleanTitle: cleanTitle || input.trim(),
    project: stage1.project,
    contexts: stage1.contexts,
    cognitiveLoad: stage1.cognitiveLoad,
    prioritySlot: stage1.prioritySlot,
    estimateMin: stage1.estimateMin,
    dueDate,
    scheduledDate: dueDate,
    recurRule: stage1.recurRule,
    recurWeekday,
    recurrenceRaw: stage1.recurrenceRaw,
    recurrenceAfterComplete: stage1.recurrenceAfterComplete,
    tags: tags.slice(0, 12),
    tokens: stage1.tokens,
  };
}

/**
 * Synchronous parse using already-loaded chrono-node/en cache (if available).
 * Zero initial bundle penalty until `preloadTaskDateParser()` or `parseTaskNlpAsync()` runs.
 */
export function parseTaskNlpSync(
  input: string,
  options?: {
    dismissedIds?: ReadonlySet<string>;
    refDate?: Date;
    timeZone?: string;
  },
): ParsedTaskInput {
  const dismissedIds = options?.dismissedIds ?? new Set<string>();
  const refDate = options?.refDate ?? new Date();
  const stage1 = parseTokensStage(input, dismissedIds);

  let dueDate: string | null = null;
  if (chronoModuleCache && stage1.remaining.trim().length >= 3) {
    const parser = chronoModuleCache;
    const [hit] = parser.parse(stage1.remaining, refDate, { forwardDate: true });
    if (hit && !isLikelyFalseChronoHit(hit.text)) {
      const id = `date:${hit.text.trim().toLowerCase()}`;
      if (!dismissedIds.has(id)) {
        dueDate = toLocalDayDate(hit.start.date(), options?.timeZone);
        stage1.tokens.push({
          id,
          kind: 'date',
          raw: hit.text,
          label: `Due ${dueDate}`,
          start: hit.index,
          end: hit.index + hit.text.length,
        });
        stage1.stripMask.push([hit.index, hit.index + hit.text.length]);
      }
    }
  }

  return finalizeResult(input, stage1, dueDate, refDate, options?.timeZone);
}

/**
 * Full async parse that dynamically loads `chrono-node/en` on demand.
 */
export async function parseTaskNlpAsync(
  input: string,
  options?: {
    dismissedIds?: ReadonlySet<string>;
    refDate?: Date;
    timeZone?: string;
  },
): Promise<ParsedTaskInput> {
  await preloadTaskDateParser();
  return parseTaskNlpSync(input, options);
}
