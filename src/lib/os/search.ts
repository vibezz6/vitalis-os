import { extractInlineTags, formatDateInTimeZone, formatMinutes } from '@/lib/format';
import type { DailyEntry, OSPayload } from '@/types/os';

export type OSSearchKind =
  | 'journal'
  | 'task'
  | 'vault'
  | 'study'
  | 'workout'
  | 'review'
  | 'horizon'
  | 'habit'
  | 'experiment'
  | 'decision'
  | 'commitment'
  | 'benchmark';

export interface OSSearchResult {
  id: string;
  kind: OSSearchKind;
  title: string;
  subtitle: string;
  href: string;
  badge?: string;
  date?: string;
  score: number;
}

interface SearchDoc {
  id: string;
  kind: OSSearchKind;
  title: string;
  subtitle: string;
  href: string;
  badge?: string;
  date?: string;
  body: string;
  tags: string[];
  pinned?: boolean;
}

interface IndexedSearchDoc extends SearchDoc {
  haystack: string;
}

export type OSSearchIndex = {
  docs: IndexedSearchDoc[];
};

const searchIndexCache = new WeakMap<OSPayload, OSSearchIndex>();

const TIER_PREFIX = 4;
const TIER_TITLE = 3;
const TIER_TITLE_TOKENS = 2;
const TIER_BODY = 1;

function tokenize(rawQuery: string): string[] {
  const trimmed = rawQuery.trim().toLowerCase();
  if (!trimmed) return [];
  return trimmed.split(/\s+/).filter(Boolean);
}

function tagName(token: string): string | null {
  if (!token.startsWith('#') || token.length < 2) return null;
  return token.slice(1);
}

function normalizeTag(value: string): string {
  return value.trim().replace(/^#/, '').toLowerCase();
}

function uniqueTags(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (!value) continue;
    const key = normalizeTag(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

function journalNoteText(entry: DailyEntry): string {
  return entry.quick_notes
    .map((note) => note.text.trim())
    .filter(Boolean)
    .join('\n');
}

function firstLine(text: string): string {
  const line = text
    .split('\n')
    .map((part) => part.trim())
    .find(Boolean);
  return line ?? '';
}

function clip(text: string, max = 88): string {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

function capitalizeKind(kind: string): string {
  if (!kind) return 'Saved Links';
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

function recencyValue(date?: string): number {
  if (!date) return 0;
  const iso = date.length === 10 ? `${date}T12:00:00Z` : date;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 0;
  return ms / 86_400_000;
}

function haystackFor(doc: SearchDoc): string {
  const tagText = doc.tags.map((tag) => `#${tag} ${tag}`).join(' ');
  return `${doc.title} ${doc.subtitle} ${doc.body} ${doc.date ?? ''} ${tagText}`.toLowerCase();
}

function tokenMatches(doc: SearchDoc, haystack: string, token: string): boolean {
  const tag = tagName(token);
  if (tag) {
    if (doc.tags.includes(tag)) return true;
    return haystack.includes(`#${tag}`);
  }
  return haystack.includes(token);
}

function titleToken(token: string): string {
  return tagName(token) ?? token;
}

function matchTier(doc: SearchDoc, haystack: string, tokens: string[], fullQuery: string): number | null {
  if (!tokens.every((token) => tokenMatches(doc, haystack, token))) return null;

  const title = doc.title.toLowerCase();
  const query = fullQuery.replace(/^#/, '');
  if (title.startsWith(fullQuery) || (query !== fullQuery && title.startsWith(query))) {
    return TIER_PREFIX;
  }
  if (title.includes(fullQuery) || (query !== fullQuery && title.includes(query))) {
    return TIER_TITLE;
  }
  if (tokens.every((token) => title.includes(titleToken(token)))) {
    return TIER_TITLE_TOKENS;
  }
  return TIER_BODY;
}

function scoreDoc(doc: SearchDoc, tier: number): number {
  const pinnedBoost = doc.pinned ? 0.1 : 0;
  return tier * 1_000_000 + recencyValue(doc.date) + pinnedBoost;
}

function journalTitle(entry: DailyEntry): string {
  const note = firstLine(journalNoteText(entry));
  if (note) return clip(note, 80);
  const markdown = firstLine(entry.journal_markdown);
  if (markdown) return clip(markdown, 80);
  if (entry.mood?.trim()) return entry.mood.trim();
  return `Journal ${entry.day_date}`;
}

function collectDocs(data: OSPayload): SearchDoc[] {
  const docs: SearchDoc[] = [];

  for (const entry of data.dailyEntries) {
    const notes = journalNoteText(entry);
    const markdown = entry.journal_markdown ?? '';
    const inlineTags = uniqueTags([
      ...entry.tags,
      ...extractInlineTags(notes),
      ...extractInlineTags(markdown),
    ]);
    const subtitleParts = [
      entry.day_date,
      entry.mood?.trim() || null,
      inlineTags.length > 0 ? inlineTags.map((tag) => `#${tag}`).join(' ') : null,
    ].filter(Boolean);
    docs.push({
      id: `journal:${entry.id}`,
      kind: 'journal',
      title: journalTitle(entry),
      subtitle: subtitleParts.join(' · '),
      href: `/journal?date=${entry.day_date}`,
      badge: entry.pinned ? 'Pinned' : undefined,
      date: entry.day_date,
      body: [notes, markdown, entry.mood ?? '', entry.day_date, inlineTags.join(' ')].join('\n'),
      tags: inlineTags,
      pinned: entry.pinned,
    });
  }

  for (const task of data.tasks) {
    if (task.status === 'archived') continue;
    const badge = task.is_priority ? 'MIT' : task.status === 'done' ? 'Done' : 'Task';
    const subtitleParts = [
      task.category?.trim() || null,
      task.scheduled_date ? `Scheduled ${task.scheduled_date}` : null,
      task.due_date ? `Due ${task.due_date}` : null,
    ].filter(Boolean);
    docs.push({
      id: `task:${task.id}`,
      kind: 'task',
      title: task.title,
      subtitle: subtitleParts.join(' · ') || 'Task',
      href: '/today',
      badge,
      date: task.scheduled_date || task.due_date || task.created_at,
      body: [task.title, task.notes ?? '', task.category ?? '', task.scheduled_date ?? '', task.due_date ?? ''].join(
        '\n',
      ),
      tags: uniqueTags(task.tags ?? []),
    });
  }

  for (const item of data.vaultItems) {
    docs.push({
      id: `vault:${item.id}`,
      kind: 'vault',
      title: item.title,
      subtitle: [item.url, item.status, item.notes].filter(Boolean).join(' · ') || capitalizeKind(item.kind),
      href: '/journal?tab=saved',
      badge: capitalizeKind(item.kind),
      date: item.created_at,
      body: [item.title, item.url ?? '', item.notes ?? '', item.kind, item.status].join('\n'),
      tags: [],
    });
  }

  for (const session of data.studySessions) {
    const rating = session.focus_rating ? ` · ${session.focus_rating}/5` : '';
    docs.push({
      id: `study:${session.id}`,
      kind: 'study',
      title: session.topic?.trim() ? `${session.subject} · ${session.topic.trim()}` : session.subject,
      subtitle: `${formatMinutes(session.duration_min)}${rating} · ${session.day_date}`,
      href: `/journal?date=${session.day_date}`,
      badge: capitalizeKind(session.kind),
      date: session.day_date,
      body: [session.subject, session.topic ?? '', session.notes ?? '', session.kind, session.day_date].join('\n'),
      tags: [],
    });
  }

  for (const session of data.workoutSessions) {
    docs.push({
      id: `workout:${session.id}`,
      kind: 'workout',
      title: session.title,
      subtitle: [session.day_date, session.focus, session.notes].filter(Boolean).join(' · '),
      href: '/workout',
      badge: 'Workout',
      date: session.day_date,
      body: [session.title, session.notes ?? '', session.focus ?? '', session.day_date].join('\n'),
      tags: [],
    });
  }

  for (const workout of data.whoopWorkouts) {
    const dayDate = formatDateInTimeZone(workout.start_time, data.timezone);
    const title = workout.sport_name?.trim() || 'WHOOP workout';
    docs.push({
      id: `whoop-workout:${workout.id}`,
      kind: 'workout',
      title,
      subtitle: [dayDate, workout.duration_min != null ? formatMinutes(workout.duration_min) : null]
        .filter(Boolean)
        .join(' · '),
      href: '/workout',
      badge: 'WHOOP',
      date: dayDate,
      body: [title, workout.sport_name ?? '', dayDate].join('\n'),
      tags: [],
    });
  }

  for (const review of data.weeklyReviews) {
    const title = review.biggest_win?.trim() || `Week of ${review.week_start_date}`;
    docs.push({
      id: `review:${review.id}`,
      kind: 'review',
      title: clip(title, 80),
      subtitle: [`Week of ${review.week_start_date}`, review.next_focus, review.friction]
        .filter(Boolean)
        .join(' · '),
      href: '/journal?view=review',
      badge: 'Review',
      date: review.week_start_date,
      body: [review.biggest_win ?? '', review.friction ?? '', review.next_focus ?? '', review.week_start_date].join(
        '\n',
      ),
      tags: [],
    });
  }

  const goalsById = new Map(data.goals.map((goal) => [goal.id, goal]));

  for (const goal of data.goals) {
    const milestones = data.goalMilestones.filter((milestone) => milestone.goal_id === goal.id);
    docs.push({
      id: `horizon:${goal.id}`,
      kind: 'horizon',
      title: goal.title,
      subtitle: [capitalizeKind(goal.domain), goal.status, goal.notes].filter(Boolean).join(' · '),
      href: '/today',
      badge: 'Horizon',
      date: goal.target_date || goal.created_at,
      body: [goal.title, goal.notes ?? '', goal.domain, ...milestones.map((milestone) => milestone.title)].join('\n'),
      tags: [],
    });
  }

  for (const milestone of data.goalMilestones) {
    const goal = goalsById.get(milestone.goal_id);
    docs.push({
      id: `milestone:${milestone.id}`,
      kind: 'horizon',
      title: milestone.title,
      subtitle: [goal?.title, goal?.domain ? capitalizeKind(goal.domain) : null, milestone.target_date]
        .filter(Boolean)
        .join(' · '),
      href: '/today',
      badge: milestone.done ? 'Done' : 'Milestone',
      date: milestone.target_date || milestone.created_at,
      body: [milestone.title, goal?.title ?? '', goal?.notes ?? '', goal?.domain ?? ''].join('\n'),
      tags: [],
    });
  }

  for (const habit of data.habits) {
    if (habit.archived) continue;
    docs.push({
      id: `habit:${habit.id}`,
      kind: 'habit',
      title: habit.name,
      subtitle: [habit.cadence, habit.time_of_day].filter(Boolean).join(' · '),
      href: '/today',
      badge: 'Habit',
      date: habit.created_at,
      body: [habit.name, habit.cadence, habit.time_of_day ?? ''].join('\n'),
      tags: [],
    });
  }

  for (const experiment of data.experiments ?? []) {
    docs.push({
      id: `experiment:${experiment.id}`,
      kind: 'experiment',
      title: experiment.title,
      subtitle: [experiment.status, experiment.start_date, experiment.hypothesis]
        .filter(Boolean)
        .join(' · '),
      href: '/charts?view=lab',
      badge: 'Lab',
      date: experiment.start_date,
      body: [
        experiment.title,
        experiment.protocol ?? '',
        experiment.hypothesis ?? '',
        experiment.conclusion ?? '',
        experiment.status,
      ].join('\n'),
      tags: [],
    });
  }

  for (const decision of data.decisions ?? []) {
    docs.push({
      id: `decision:${decision.id}`,
      kind: 'decision',
      title: decision.title,
      subtitle: [decision.decided_date, decision.choice, decision.status].filter(Boolean).join(' · '),
      href: '/journal?view=decisions',
      badge: decision.status === 'reviewed' ? 'Reviewed' : 'Decision',
      date: decision.decided_date,
      body: [
        decision.title,
        decision.choice,
        decision.context ?? '',
        decision.expected_outcome ?? '',
        decision.actual_outcome ?? '',
      ].join('\n'),
      tags: [],
    });
  }

  for (const commitment of data.commitments ?? []) {
    if (commitment.status === 'canceled') continue;
    docs.push({
      id: `commitment:${commitment.id}`,
      kind: 'commitment',
      title: commitment.name,
      subtitle: [commitment.category, commitment.cadence, commitment.next_due_date]
        .filter(Boolean)
        .join(' · '),
      href: '/settings#commitments',
      badge: 'Commitment',
      date: commitment.next_due_date,
      body: [
        commitment.name,
        commitment.category,
        commitment.cadence,
        commitment.notes ?? '',
      ].join('\n'),
      tags: [],
    });
  }

  for (const benchmark of data.benchmarks ?? []) {
    docs.push({
      id: `benchmark:${benchmark.id}`,
      kind: 'benchmark',
      title: benchmark.name,
      subtitle: [`${benchmark.metric_value} ${benchmark.unit}`, benchmark.day_date, benchmark.notes]
        .filter(Boolean)
        .join(' · '),
      href: '/workout',
      badge: 'Benchmark',
      date: benchmark.day_date,
      body: [benchmark.name, benchmark.notes ?? '', benchmark.unit].join('\n'),
      tags: [],
    });
  }

  return docs;
}

export function buildSearchIndex(data: OSPayload): OSSearchIndex {
  const cached = searchIndexCache.get(data);
  if (cached) return cached;

  const docs: IndexedSearchDoc[] = collectDocs(data).map((doc) => ({
    ...doc,
    haystack: haystackFor(doc),
  }));
  const index: OSSearchIndex = { docs };
  searchIndexCache.set(data, index);
  return index;
}

export function querySearchIndex(
  index: OSSearchIndex,
  rawQuery: string,
  limit = 18,
): OSSearchResult[] {
  const tokens = tokenize(rawQuery);
  if (tokens.length === 0) return [];

  const fullQuery = tokens.join(' ');
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 18;
  if (cap === 0) return [];

  const ranked: OSSearchResult[] = [];
  for (const doc of index.docs) {
    const tier = matchTier(doc, doc.haystack, tokens, fullQuery);
    if (tier == null) continue;
    ranked.push({
      id: doc.id,
      kind: doc.kind,
      title: doc.title,
      subtitle: doc.subtitle,
      href: doc.href,
      badge: doc.badge,
      date: doc.date,
      score: scoreDoc(doc, tier),
    });
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.date ?? '').localeCompare(a.date ?? '');
  });

  return ranked.slice(0, cap);
}

export function searchOS(data: OSPayload, rawQuery: string, limit = 18): OSSearchResult[] {
  return querySearchIndex(buildSearchIndex(data), rawQuery, limit);
}
