import { describe, expect, it } from 'vitest';
import {
  extractInlineTags,
  extractZoneMinutes,
  formatDateInTimeZone,
  formatMinutes,
  isValidTimeZone,
} from '@/lib/format';

describe('formatDateInTimeZone', () => {
  it('formats the same UTC instant across UTC, America/New_York, and America/Los_Angeles', () => {
    const instant = '2026-12-30T16:15:00.000Z';
    expect(formatDateInTimeZone(instant, 'UTC')).toBe('2026-12-30');
    expect(formatDateInTimeZone(instant, 'America/New_York')).toBe('2026-12-30');
    expect(formatDateInTimeZone(instant, 'America/Los_Angeles')).toBe('2026-12-30');
  });

  it('handles midnight crossover when UTC is already the next calendar day', () => {
    const afterUtcMidnight = '2026-12-30T04:30:00.000Z';
    expect(formatDateInTimeZone(afterUtcMidnight, 'UTC')).toBe('2026-12-30');
    expect(formatDateInTimeZone(afterUtcMidnight, 'America/New_York')).toBe('2026-12-29');
    expect(formatDateInTimeZone(afterUtcMidnight, 'America/Los_Angeles')).toBe('2026-12-29');

    const afterEasternMidnight = '2026-12-30T06:10:00.000Z';
    expect(formatDateInTimeZone(afterEasternMidnight, 'UTC')).toBe('2026-12-30');
    expect(formatDateInTimeZone(afterEasternMidnight, 'America/New_York')).toBe('2026-12-30');
    expect(formatDateInTimeZone(afterEasternMidnight, 'America/Los_Angeles')).toBe('2026-12-29');
  });
});

describe('extractInlineTags', () => {
  it('deduplicates, strips punctuation boundaries, and normalizes case', () => {
    expect(extractInlineTags('Lift #Strength, then #strength and #HRV.')).toEqual([
      'strength',
      'hrv',
    ]);
    expect(extractInlineTags('#Focus-block notes #focus-block')).toEqual(['focus-block']);
    expect(extractInlineTags('no tags here')).toEqual([]);
    expect(extractInlineTags(null)).toEqual([]);
    expect(extractInlineTags('#123skip #ok_tag')).toEqual(['ok_tag']);
  });
});

describe('isValidTimeZone', () => {
  it('accepts valid IANA zones and rejects invalid strings', () => {
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('America/New_York')).toBe(true);
    expect(isValidTimeZone('America/Los_Angeles')).toBe(true);
    expect(isValidTimeZone('Not/A_Zone')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone(null)).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
    expect(isValidTimeZone('x'.repeat(65))).toBe(false);
  });
});

describe('duration helpers', () => {
  it('formats minutes and sleep-length durations', () => {
    expect(formatMinutes(null)).toBe('—');
    expect(formatMinutes(undefined)).toBe('—');
    expect(formatMinutes(Number.NaN)).toBe('—');
    expect(formatMinutes(0)).toBe('0m');
    expect(formatMinutes(45)).toBe('45m');
    expect(formatMinutes(60)).toBe('1h');
    expect(formatMinutes(90)).toBe('1h 30m');
    expect(formatMinutes(125)).toBe('2h 05m');
    expect(formatMinutes(450)).toBe('7h 30m');
  });

  it('converts WHOOP HR zone millisecond durations into minutes', () => {
    expect(extractZoneMinutes(null)).toEqual({ z1: 0, z2: 0, z3: 0, z4: 0, z5: 0, total: 0 });
    expect(
      extractZoneMinutes({
        zone_zero_milli: 60_000,
        zone_one_milli: 240_000,
        zone_two_milli: 720_000,
        zone_three_milli: 900_000,
        zone_four_milli: 360_000,
        zone_five_milli: 120_000,
      }),
    ).toEqual({ z1: 5, z2: 12, z3: 15, z4: 6, z5: 2, total: 40 });
  });
});
