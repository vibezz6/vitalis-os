import { describe, expect, it } from 'vitest';
import {
  buildSnapStoragePath,
  decodeBase64Image,
  DesktopSnapJsonUploadSchema,
  DesktopSnapPatchSchema,
  detectImageMimeFromBytes,
  isRedactedSnapMetadata,
} from '@/lib/desktop/snaps';
import { buildDayTimelineEvents } from '@/features/snaps/DayHistorySnapsPanel';
import { isDesktopAuthBypass } from '@/proxy';

describe('v2.13 desktop snaps helpers & security', () => {
  it('detects JPEG, PNG, and WebP from magic bytes and rejects invalid headers', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    const svg = new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'));

    expect(detectImageMimeFromBytes(jpeg)).toBe('image/jpeg');
    expect(detectImageMimeFromBytes(png)).toBe('image/png');
    expect(detectImageMimeFromBytes(webp)).toBe('image/webp');
    expect(detectImageMimeFromBytes(svg)).toBeNull();
    expect(detectImageMimeFromBytes(new Uint8Array([0xff, 0xd8]))).toBeNull();
  });

  it('redacts password managers and banking domains while allowing regular work apps', () => {
    expect(isRedactedSnapMetadata('1Password', null)).toBe(true);
    expect(isRedactedSnapMetadata('Keychain Access', null)).toBe(true);
    expect(isRedactedSnapMetadata('Safari', 'secure.chase.com')).toBe(true);
    expect(isRedactedSnapMetadata('Chrome', 'bitwarden.com')).toBe(true);

    expect(isRedactedSnapMetadata('Google Chrome', 'github.com')).toBe(false);
    expect(isRedactedSnapMetadata('Cursor', null)).toBe(false);
  });

  it('builds scoped per-user storage paths and decodes base64 payloads safely', () => {
    const p = buildSnapStoragePath({
      userId: '11111111-1111-4111-8111-111111111111',
      dayDate: '2027-01-01',
      snapId: '22222222-2222-4222-8222-222222222222',
      mimeType: 'image/jpeg',
    });
    expect(p).toBe(
      '11111111-1111-4111-8111-111111111111/2027-01-01/22222222-2222-4222-8222-222222222222.jpg',
    );

    const b64 = Buffer.from('hello-screenshot').toString('base64');
    expect(decodeBase64Image(`data:image/jpeg;base64,${b64}`)?.toString('utf8')).toBe(
      'hello-screenshot',
    );
    expect(decodeBase64Image('not!valid@base64')).toBeNull();
  });

  it('validates strict upload & patch schemas', () => {
    const validUpload = DesktopSnapJsonUploadSchema.safeParse({
      id: '4e545a89-4cc0-40fe-a5d8-81de40f77bb6',
      dayDate: '2027-01-01',
      capturedAt: '2027-01-01T20:52:00.000Z',
      sourceApp: 'Google Chrome',
      domain: 'github.com',
      note: 'Reviewing PR',
      ocrExcerpt: 'Merge pull request',
      destination: 'journal',
      width: 1400,
      height: 904,
      mimeType: 'image/jpeg',
      imageBase64: 'AAAAAAAAAAAAAAAAAAAAAA==',
    });
    expect(validUpload.success).toBe(true);

    const extraField = DesktopSnapJsonUploadSchema.safeParse({
      imageBase64: 'AAAAAAAAAAAAAAAAAAAAAA==',
      unexpected: true,
    });
    expect(extraField.success).toBe(false);

    expect(DesktopSnapPatchSchema.safeParse({ note: 'Updated caption' }).success).toBe(true);
    expect(DesktopSnapPatchSchema.safeParse({ note: 'x', extra: 1 }).success).toBe(false);
  });

  it('permits desktop bearer auth only on valid /api/desktop/snaps UUID paths', () => {
    const uuid = '4e545a89-4cc0-40fe-a5d8-81de40f77bb6';
    const auth = 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.c2ln';
    expect(isDesktopAuthBypass('/api/desktop/snaps', 'POST', auth)).toBe(true);
    expect(isDesktopAuthBypass(`/api/desktop/snaps/${uuid}`, 'DELETE', auth)).toBe(true);
    expect(isDesktopAuthBypass(`/api/desktop/snaps/${uuid}/image`, 'GET', auth)).toBe(true);

    expect(isDesktopAuthBypass('/api/desktop/snaps', 'POST', null)).toBe(false);
    expect(isDesktopAuthBypass('/api/desktop/snaps/not-a-uuid', 'GET', auth)).toBe(false);
    expect(isDesktopAuthBypass(`/api/desktop/snaps/${uuid}/other`, 'GET', auth)).toBe(false);
    expect(isDesktopAuthBypass('/api/desktop/snaps/../../etc/passwd', 'GET', auth)).toBe(false);
  });

  it('merges snaps, focus sessions, completed tasks, and quick notes into a reverse-chronological Day History', () => {
    const events = buildDayTimelineEvents({
      snaps: [
        {
          id: 'snap-1',
          dayDate: '2027-01-01',
          capturedAt: '2027-01-01T15:30:00.000Z',
          sourceApp: 'Cursor',
          domain: null,
          note: 'Implemented snaps panel',
          ocrExcerpt: null,
          destination: 'journal',
          mimeType: 'image/jpeg',
          width: 1200,
          height: 800,
          byteSize: 42000,
          imageUrl: '/api/desktop/snaps/snap-1/image',
        },
      ],
      studySessions: [
        {
          id: 'focus-1',
          user_id: 'u1',
          day_date: '2027-01-01',
          subject: 'Malex Math',
          kind: 'study',
          duration_min: 45,
          focus_rating: 5,
          notes: null,
          task_id: null,
          goal_id: null,
          mode: 'stopwatch',
          planned_min: 50,
          time_of_day: 'afternoon',
          topic: null,
          started_at: '2027-01-01T14:00:00.000Z',
          is_lock_in: true,
          preset_key: 'malex-math',
          verified_sec: 2700,
          trimmed_idle_sec: 0,
          idle_pauses: 0,
          app_breakdown: [],
          created_at: '2027-01-01T14:45:00.000Z',
        },
      ],
      tasksCompleted: [
        {
          id: 'task-1',
          user_id: 'u1',
          title: 'Ship visual Day History',
          notes: null,
          status: 'done',
          is_priority: true,
          priority_slot: 1,
          category: 'work',
          goal_id: null,
          scheduled_date: '2027-01-01',
          due_date: null,
          completed_at: '2027-01-01T16:10:00.000Z',
          completed_day_date: '2027-01-01',
          estimate_min: null,
          recur_parent_id: null,
          recur_rule: null,
          recur_weekday: null,
          tags: [],
          sort_order: 0,
          created_at: '2027-01-01T12:00:00.000Z',
          updated_at: '2027-01-01T16:10:00.000Z',
        },
      ],
      quickNotes: [
        {
          id: 'note-1',
          text: 'Need to review test coverage',
          created_at: '2027-01-01T15:00:00.000Z',
        },
      ],
    });

    expect(events.map((e) => e.kind)).toEqual(['task', 'snap', 'note', 'focus']);
    expect(events[0].kind === 'task' && events[0].isPriority).toBe(true);
    expect(events[3].kind === 'focus' && events[3].isLockIn).toBe(true);
  });
});
