import { describe, expect, it } from 'vitest';
import {
  BackupPayloadSchema,
  csvEscape,
  stripBackupSecrets,
  summarizeBackupCounts,
  totalBackupRows,
} from '@/lib/os/backup';

describe('csvEscape', () => {
  it('neutralizes spreadsheet formula prefixes including a leading dash bullet', () => {
    expect(csvEscape('=1+1')).toBe("'=1+1");
    expect(csvEscape('+cmd')).toBe("'+cmd");
    expect(csvEscape('- quick bullet')).toBe("'- quick bullet");
    expect(csvEscape('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvEscape('\tsecret')).toBe("'\tsecret");
    expect(csvEscape('\rsecret')).toBe('"\'\rsecret"');
    expect(csvEscape('  =hidden')).toBe("'  =hidden");
  });

  it('escapes embedded quotes, commas, and newlines with RFC-4180 quoting', () => {
    expect(csvEscape('say "hello"')).toBe('"say ""hello"""');
    expect(csvEscape('recovery, hrv')).toBe('"recovery, hrv"');
    expect(csvEscape('line1\nline2')).toBe('"line1\nline2"');
    expect(csvEscape('plain')).toBe('plain');
    expect(csvEscape(null)).toBe('');
    expect(csvEscape(42)).toBe('42');
  });
});

describe('BackupPayloadSchema', () => {
  const validBackup = {
    app: 'MalexOS' as const,
    exportedAt: '2026-12-30T12:00:00.000Z',
    schemaVersion: 1,
    profile: { id: '11111111-1111-4111-8111-111111111111', display_name: 'Alex' },
    tasks: [{ id: 'task-1', title: 'Write tests' }],
    habits: [{ id: 'habit-1', name: 'Walk' }],
  };

  it('accepts a valid MalexOS v1 backup', () => {
    const parsed = BackupPayloadSchema.safeParse(validBackup);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.app).toBe('MalexOS');
    expect(parsed.data.schemaVersion).toBe(1);
    expect(parsed.data.tasks).toHaveLength(1);
  });

  it('rejects a payload whose app literal is not MalexOS', () => {
    const parsed = BackupPayloadSchema.safeParse({
      ...validBackup,
      app: 'OtherApp',
    });
    expect(parsed.success).toBe(false);
  });

  it('strips whoop_connections and token secrets before accepting the backup', () => {
    const parsed = BackupPayloadSchema.safeParse({
      ...validBackup,
      whoop_connections: [{ access_token: 'live-access', refresh_token: 'live-refresh' }],
      access_token: 'live-access',
      refresh_token: 'live-refresh',
      nested: {
        access_token: 'nested-access',
        keep: true,
      },
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).not.toHaveProperty('whoop_connections');
    expect(parsed.data).not.toHaveProperty('access_token');
    expect(parsed.data).not.toHaveProperty('refresh_token');
    expect(JSON.stringify(parsed.data)).not.toContain('live-access');
    expect(JSON.stringify(parsed.data)).not.toContain('live-refresh');
    expect(JSON.stringify(parsed.data)).not.toContain('nested-access');
  });

  it('accepts an optional desktopActivityBlocks array', () => {
    const parsed = BackupPayloadSchema.safeParse({
      ...validBackup,
      desktopActivityBlocks: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          day_date: '2026-12-30',
          started_at: '2026-12-30T15:00:00.000Z',
          ended_at: '2026-12-30T15:05:00.000Z',
          duration_sec: 300,
          category: 'deep_work',
          app_name: 'Cursor',
          device_id: null,
        },
      ],
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.desktopActivityBlocks).toHaveLength(1);
  });
});

describe('stripBackupSecrets', () => {
  it('strips desktop pairing secrets and token material', () => {
    const cleaned = stripBackupSecrets({
      app: 'MalexOS',
      token_hash: 'hashed-desktop-token',
      desktop_tokens: [{ token_hash: 'nested-hash', plaintext: 'pair-code' }],
      plaintext: 'raw-desktop-token',
      refresh_token: 'live-refresh',
      nested: {
        token_hash: 'inner-hash',
        keep: true,
      },
    }) as Record<string, unknown>;

    expect(cleaned).not.toHaveProperty('token_hash');
    expect(cleaned).not.toHaveProperty('desktop_tokens');
    expect(cleaned).not.toHaveProperty('plaintext');
    expect(cleaned).not.toHaveProperty('refresh_token');
    expect(cleaned.nested).toEqual({ keep: true });
    expect(JSON.stringify(cleaned)).not.toContain('hashed-desktop-token');
    expect(JSON.stringify(cleaned)).not.toContain('pair-code');
    expect(JSON.stringify(cleaned)).not.toContain('raw-desktop-token');
    expect(JSON.stringify(cleaned)).not.toContain('live-refresh');
  });
});

describe('summarizeBackupCounts', () => {
  it('totals rows accurately across profile, arrays, and scratchpad', () => {
    const parsed = BackupPayloadSchema.parse({
      app: 'MalexOS',
      exportedAt: '2026-12-30T12:00:00.000Z',
      profile: { id: '11111111-1111-4111-8111-111111111111' },
      whoopDailyMetrics: [{ day_date: '2026-12-29' }, { day_date: '2026-12-30' }],
      tasks: [{ id: 't1' }, { id: 't2' }, { id: 't3' }],
      habits: [{ id: 'h1' }],
      habitLogs: [{ id: 'l1' }, { id: 'l2' }],
      scratchpad: { body: 'notes' },
      vaultItems: [{ id: 'v1' }],
    });

    const counts = summarizeBackupCounts(parsed);
    expect(counts.profile).toBe(1);
    expect(counts.whoopDailyMetrics).toBe(2);
    expect(counts.tasks).toBe(3);
    expect(counts.habits).toBe(1);
    expect(counts.habitLogs).toBe(2);
    expect(counts.scratchpad).toBe(1);
    expect(counts.vaultItems).toBe(1);
    expect(counts.whoopWorkouts).toBe(0);
    expect(counts.desktopActivityBlocks).toBe(0);
    expect(totalBackupRows(counts)).toBe(11);
  });
});
