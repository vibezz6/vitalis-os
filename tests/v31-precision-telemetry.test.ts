import { describe, expect, it } from 'vitest';
import {
  DesktopTelemetrySchema,
  hasForbiddenPrivacyKey,
  normalizeTelemetryBlocks,
  sanitizeProjectLabel,
} from '@/lib/desktop/schemas';
import {
  normalizeDesktopRollupRows,
  rollupDesktopDays,
  type DesktopRollupRpcRow,
} from '@/lib/analytics/desktop-physiology';
import { buildTodayAttentionSummary } from '@/lib/lockin/analytics';
import { computeActivityIntelligence } from '@/lib/v3/autopilot';
import type { DesktopActivityBlock, OSPayload } from '@/types/os';

describe('v3.1 Precision Activity Telemetry', () => {
  it('validates and normalizes v3.1 precision fields while enforcing privacy redaction', () => {
    const payload = {
      deviceId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      sentAt: '2027-01-02T15:05:00.000Z',
      blocks: [
        {
          started_at: '2027-01-02T15:00:00.000Z',
          ended_at: '2027-01-02T15:02:00.000Z',
          category: 'deep_work',
          app_name: 'Cursor',
          domain: null,
          context_switches: 0,
          engagement_mode: 'active_creation',
          micro_glances: 2,
          focus_quality: 94,
          input_cadence_score: 76,
          project_label: 'vitalis-os',
        },
        {
          started_at: '2027-01-02T15:02:00.000Z',
          ended_at: '2027-01-02T15:03:00.000Z',
          category: 'private',
          app_name: '1Password',
          domain: 'chase.com',
          context_switches: 0,
          engagement_mode: 'active_creation',
          micro_glances: 0,
          focus_quality: 88,
          input_cadence_score: 50,
          project_label: 'secret-vault',
        },
      ],
    };

    expect(hasForbiddenPrivacyKey(payload)).toBeNull();
    expect(DesktopTelemetrySchema.safeParse(payload).success).toBe(true);

    const normalized = normalizeTelemetryBlocks(
      payload.blocks,
      'America/New_York',
      new Date('2027-01-02T15:10:00.000Z'),
    );

    expect(normalized).toHaveLength(2);
    expect(normalized[0]).toMatchObject({
      category: 'deep_work',
      app_name: 'Cursor',
      duration_sec: 120,
      engagement_mode: 'active_creation',
      micro_glances: 2,
      focus_quality: 94,
      input_cadence_score: 76,
      project_label: 'vitalis-os',
    });

    // Private blocks must scrub app_name, domain, focus_quality, input_cadence_score, and project_label.
    expect(normalized[1]).toMatchObject({
      category: 'private',
      app_name: 'Private',
      domain: null,
      focus_quality: null,
      input_cadence_score: null,
      project_label: null,
    });
  });

  it('remains backwards-compatible with legacy telemetry payloads omitting v3.1 fields', () => {
    const legacy = normalizeTelemetryBlocks(
      [
        {
          started_at: '2027-01-02T14:00:00.000Z',
          ended_at: '2027-01-02T14:05:00.000Z',
          category: 'deep_work',
          app_name: 'Xcode',
          domain: null,
          context_switches: 1,
        },
      ],
      'America/New_York',
      new Date('2027-01-02T15:00:00.000Z'),
    );

    expect(legacy[0]).toMatchObject({
      app_name: 'Xcode',
      duration_sec: 300,
      engagement_mode: null,
      micro_glances: 0,
      focus_quality: null,
      input_cadence_score: null,
      project_label: null,
    });
  });

  it('sanitizes project labels by stripping path separators and rejecting dot/tilde tokens', () => {
    expect(sanitizeProjectLabel('vitalis-os')).toBe('vitalis-os');
    expect(sanitizeProjectLabel('/Users/alex/vitalis-os')).toBe('Usersalexvitalis-os');
    expect(sanitizeProjectLabel('..')).toBeNull();
    expect(sanitizeProjectLabel('~/secret')).toBeNull();
    expect(sanitizeProjectLabel('   ')).toBeNull();
  });

  it('computes precision rollups across both raw block rollups and v2 SQL RPC rows', () => {
    const blocks: DesktopActivityBlock[] = [
      {
        id: 'b1',
        user_id: 'u1',
        device_id: 'd1',
        day_date: '2027-01-02',
        started_at: '2027-01-02T14:00:00.000Z',
        ended_at: '2027-01-02T14:05:00.000Z',
        duration_sec: 300,
        category: 'deep_work',
        app_name: 'Cursor',
        domain: null,
        context_switches: 0,
        is_late_night: false,
        engagement_mode: 'active_creation',
        micro_glances: 2,
        focus_quality: 96,
        input_cadence_score: 82,
        project_label: 'vitalis-os',
        created_at: '2027-01-02T14:05:00.000Z',
        updated_at: '2027-01-02T14:05:00.000Z',
      },
      {
        id: 'b2',
        user_id: 'u1',
        device_id: 'd1',
        day_date: '2027-01-02',
        started_at: '2027-01-02T14:05:00.000Z',
        ended_at: '2027-01-02T14:10:00.000Z',
        duration_sec: 300,
        category: 'deep_work',
        app_name: 'Preview',
        domain: null,
        context_switches: 0,
        is_late_night: false,
        engagement_mode: 'active_reading',
        micro_glances: 1,
        focus_quality: 88,
        input_cadence_score: 24,
        project_label: 'Calculus',
        created_at: '2027-01-02T14:10:00.000Z',
        updated_at: '2027-01-02T14:10:00.000Z',
      },
    ];

    const rolled = rollupDesktopDays(blocks, [], 'America/New_York');
    expect(rolled).toHaveLength(1);
    expect(rolled[0].avgFocusQuality).toBe(92);
    expect(rolled[0].microGlances).toBe(3);
    expect(rolled[0].creationMin).toBe(5);
    expect(rolled[0].readingMin).toBe(5);
    expect(rolled[0].topProjects).toEqual([
      { project: 'Calculus', minutes: 5 },
      { project: 'vitalis-os', minutes: 5 },
    ]);

    const rpcRow: DesktopRollupRpcRow = {
      day_date: '2027-01-02',
      deep_work_sec: 600,
      shallow_sec: 0,
      comms_sec: 0,
      call_sec: 0,
      distraction_sec: 0,
      idle_sec: 0,
      private_sec: 0,
      context_switches: 0,
      micro_glances: 3,
      avg_focus_quality: 92,
      creation_sec: 300,
      reading_sec: 300,
      passive_media_sec: 120,
      block_count: 2,
      late_night_sec: 0,
      top_apps: [{ appName: 'Cursor', minutes: 5 }],
      top_projects: [{ project: 'vitalis-os', minutes: 5 }],
      hourly_buckets: [{ hour: 9, deepSec: 600, activeSec: 600 }],
    };

    const normalizedRpc = normalizeDesktopRollupRows([rpcRow]);
    expect(normalizedRpc[0]).toMatchObject({
      avgFocusQuality: 92,
      microGlances: 3,
      creationMin: 5,
      readingMin: 5,
      passiveMediaMin: 2,
      topProjects: [{ project: 'vitalis-os', minutes: 5 }],
    });

    const summary = buildTodayAttentionSummary({
      blocks,
      todayRollup: normalizedRpc[0],
      loggedStudyMinToday: 0,
      todayDate: '2027-01-02',
      timezone: 'America/New_York',
    });
    expect(summary.avgFocusQuality).toBe(92);
    expect(summary.microGlances).toBe(3);
    expect(summary.segments[0]).toMatchObject({
      engagementMode: 'active_creation',
      focusQuality: 96,
      microGlances: 2,
      projectLabel: 'vitalis-os',
    });

    const intel = computeActivityIntelligence({
      todayDate: '2027-01-02',
      timezone: 'America/New_York',
      studySessions: [],
      desktopActivity: {
        windowDays: 90,
        truncated: false,
        blocks,
        days: normalizedRpc,
      },
    } as unknown as OSPayload);
    expect(intel.todayFocusQuality).toBe(92);
    expect(intel.todayMicroGlances).toBe(3);
    expect(intel.todayCreationMin).toBe(5);
    expect(intel.todayReadingMin).toBe(5);
    expect(intel.todayPassiveMediaMin).toBe(2);
    expect(intel.topProjects).toEqual([{ project: 'vitalis-os', minutes: 5 }]);
  });
});
