import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DesktopQuickActionSchema } from '@/lib/desktop/schemas';
import { recentNotesFromQuickNotes, scratchpadPreviewFromBody } from '@/lib/desktop/status';

const ROOT = path.resolve(import.meta.dirname, '..');

const KNOWN_MIGRATIONS = [
  '20261228000001_initial_schema.sql',
  '20261228000002_malexos_expansion.sql',
  '20261229000003_personal_os_core.sql',
  '20261229000004_wave2_refinements.sql',
  '20261230000005_wave3_append_quick_note_rpc.sql',
  '20261230000006_wave4_atomic_journal_rpcs.sql',
  '20261230000007_wave5_life_os_core.sql',
  '20261230000008_wave6_life_os_frontier.sql',
  '20261230000009_wave6_1_hardening.sql',
  '20261230000010_wave8_personal_science_and_strength.sql',
  '20261230000011_wave9_life_ops_and_distillation.sql',
  '20261230000012_wave10_whoop_reliability_and_fk_indexes.sql',
  '20261230000013_wave11_rituals_travel_softdelete_recur.sql',
  '20261230000014_wave12_5_rpc_and_travel_hardening.sql',
  '20261231000015_wave13_desktop_companion.sql',
  '20261231000016_wave14_5_desktop_hardening.sql',
  '20270101000017_v2_sleep_and_lockin.sql',
  '20270101000018_v25_simple_mode.sql',
  '20270101000019_v212_backend_hardening.sql',
    '20270101000020_v212_drop_redundant_indexes.sql',
  '20270101000021_v213_desktop_snaps.sql',
  '20270102000022_v31_precision_telemetry.sql',
  '20270102000023_v33_snaps_evidence_search.sql',
];

describe('wave 23 menubar OS contracts', () => {
  it('accepts capture_task with isPriority true', () => {
    const parsed = DesktopQuickActionSchema.safeParse({
      action: 'capture_task',
      title: 'Write notes',
      isPriority: true,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.action === 'capture_task') {
      expect(parsed.data.isPriority).toBe(true);
    }
  });

  it('still accepts capture_task without isPriority', () => {
    expect(
      DesktopQuickActionSchema.safeParse({ action: 'capture_task', title: 'Pair the Mac' }).success,
    ).toBe(true);
  });

  it('rejects capture_task when isPriority is not a boolean', () => {
    expect(
      DesktopQuickActionSchema.safeParse({
        action: 'capture_task',
        title: 'Write notes',
        isPriority: 'yes',
      }).success,
    ).toBe(false);
  });

  it('accepts focus_extend for 5, 10, and 15 minutes', () => {
    for (const minutes of [5, 10, 15] as const) {
      const parsed = DesktopQuickActionSchema.safeParse({ action: 'focus_extend', minutes });
      expect(parsed.success).toBe(true);
      if (parsed.success && parsed.data.action === 'focus_extend') {
        expect(parsed.data.minutes).toBe(minutes);
      }
    }
  });

  it('rejects focus_extend with minutes 7, 0, or missing minutes', () => {
    expect(DesktopQuickActionSchema.safeParse({ action: 'focus_extend', minutes: 7 }).success).toBe(
      false,
    );
    expect(DesktopQuickActionSchema.safeParse({ action: 'focus_extend', minutes: 0 }).success).toBe(
      false,
    );
    expect(DesktopQuickActionSchema.safeParse({ action: 'focus_extend' }).success).toBe(false);
  });

  it('returns the last 5 quick notes newest first with camelCase createdAt', () => {
    const raw = [
      { id: 'n1', text: 'oldest', created_at: '2026-12-31T10:00:00.000Z' },
      { id: 'n2', text: 'second', created_at: '2026-12-31T11:00:00.000Z' },
      { id: 'n3', text: 'third', created_at: '2026-12-31T12:00:00.000Z' },
      { id: 'n4', text: 'fourth', created_at: '2026-12-31T13:00:00.000Z' },
      { id: 'n5', text: 'fifth', created_at: '2026-12-31T14:00:00.000Z' },
      { id: 'n6', text: 'newest', created_at: '2026-12-31T15:00:00.000Z' },
    ];
    const notes = recentNotesFromQuickNotes(raw);
    expect(notes).toHaveLength(5);
    expect(notes.map((note) => note.id)).toEqual(['n6', 'n5', 'n4', 'n3', 'n2']);
    expect(notes[0]).toEqual({
      id: 'n6',
      text: 'newest',
      createdAt: '2026-12-31T15:00:00.000Z',
    });
    expect(notes[0]).not.toHaveProperty('created_at');
  });

  it('returns an empty list for empty or non-array quick notes', () => {
    expect(recentNotesFromQuickNotes([])).toEqual([]);
    expect(recentNotesFromQuickNotes(null)).toEqual([]);
    expect(recentNotesFromQuickNotes(undefined)).toEqual([]);
    expect(recentNotesFromQuickNotes({ text: 'nope' })).toEqual([]);
    expect(recentNotesFromQuickNotes('notes')).toEqual([]);
  });

  it('returns null for empty scratchpad, full body under 300, and ellipsis tail when longer', () => {
    expect(scratchpadPreviewFromBody(null)).toBeNull();
    expect(scratchpadPreviewFromBody(undefined)).toBeNull();
    expect(scratchpadPreviewFromBody('')).toBeNull();
    expect(scratchpadPreviewFromBody('   \n  ')).toBeNull();

    const short = 'Today scratch preview';
    expect(scratchpadPreviewFromBody(short)).toBe(short);
    expect(scratchpadPreviewFromBody(`  ${short}  `)).toBe(short);

    const exact = 'a'.repeat(300);
    expect(scratchpadPreviewFromBody(exact)).toBe(exact);

    const longer = `${'b'.repeat(20)}${'c'.repeat(300)}`;
    const preview = scratchpadPreviewFromBody(longer);
    expect(preview).toBe(`…${longer.slice(-(300 - 1))}`);
    expect(preview?.startsWith('…')).toBe(true);
    expect(preview).toHaveLength(300);
  });

  it('locks quick-action route & domain handlers for focus_extend, isPriority, mit_slots_full, and 409', () => {
    const routeSource = readFileSync(
      path.resolve(ROOT, 'src/app/api/desktop/quick-action/route.ts'),
      'utf8',
    );
    const tasksSource = readFileSync(
      path.resolve(ROOT, 'src/lib/desktop/actions/tasks.ts'),
      'utf8',
    );
    expect(routeSource).toContain('focus_extend');
    expect(tasksSource).toContain('isPriority');
    expect(tasksSource).toContain('mit_slots_full');
    expect(tasksSource).toContain('409');
  });

  it('locks status.ts to select quick_notes and scratchpad', () => {
    const source = readFileSync(path.resolve(ROOT, 'src/lib/desktop/status.ts'), 'utf8');
    expect(source).toContain('quick_notes');
    expect(source).toContain('scratchpad');
  });

  it('adds no new files under supabase/migrations', () => {
    const files = readdirSync(path.resolve(ROOT, 'supabase/migrations'))
      .filter((name) => name.endsWith('.sql'))
      .sort();
    expect(files).toEqual(KNOWN_MIGRATIONS);
  });
});
