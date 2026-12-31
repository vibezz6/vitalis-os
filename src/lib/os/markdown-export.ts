import type { DaySummary, OSPayload, QuickNoteItem, WorkoutSession, WorkoutSet } from '@/types/os';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getUTCFullYear());
  const time =
    ((date.getUTCHours() & 0x1f) << 11) |
    ((date.getUTCMinutes() & 0x3f) << 5) |
    (Math.floor(date.getUTCSeconds() / 2) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) | (((date.getUTCMonth() + 1) & 0x0f) << 5) | (date.getUTCDate() & 0x1f);
  return { time, date: dosDate };
}

function writeUint16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true);
}

function writeUint32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, true);
}

/**
 * Build a standard PKZIP archive using method 0 (STORE) and IEEE CRC-32.
 * Obsidian, macOS Archive Utility, and `unzip` open the result with no extra libraries.
 */
export function buildStoredZip(files: Array<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const stamp = dosDateTime(new Date());
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name.replace(/\\/g, '/'));
    const dataBytes = encoder.encode(file.content);
    const crc = crc32(dataBytes);
    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length);
    const localView = new DataView(local.buffer);
    writeUint32(localView, 0, 0x04034b50);
    writeUint16(localView, 4, 20);
    writeUint16(localView, 6, 0x0800);
    writeUint16(localView, 8, 0);
    writeUint16(localView, 10, stamp.time);
    writeUint16(localView, 12, stamp.date);
    writeUint32(localView, 14, crc);
    writeUint32(localView, 18, dataBytes.length);
    writeUint32(localView, 22, dataBytes.length);
    writeUint16(localView, 26, nameBytes.length);
    writeUint16(localView, 28, 0);
    local.set(nameBytes, 30);
    local.set(dataBytes, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(central.buffer);
    writeUint32(centralView, 0, 0x02014b50);
    writeUint16(centralView, 4, 20);
    writeUint16(centralView, 6, 20);
    writeUint16(centralView, 8, 0x0800);
    writeUint16(centralView, 10, 0);
    writeUint16(centralView, 12, stamp.time);
    writeUint16(centralView, 14, stamp.date);
    writeUint32(centralView, 16, crc);
    writeUint32(centralView, 20, dataBytes.length);
    writeUint32(centralView, 24, dataBytes.length);
    writeUint16(centralView, 28, nameBytes.length);
    writeUint16(centralView, 30, 0);
    writeUint16(centralView, 32, 0);
    writeUint16(centralView, 34, 0);
    writeUint16(centralView, 36, 0);
    writeUint32(centralView, 38, 0);
    writeUint32(centralView, 42, offset);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  writeUint32(eocdView, 0, 0x06054b50);
  writeUint16(eocdView, 4, 0);
  writeUint16(eocdView, 6, 0);
  writeUint16(eocdView, 8, files.length);
  writeUint16(eocdView, 10, files.length);
  writeUint32(eocdView, 12, centralSize);
  writeUint32(eocdView, 16, offset);
  writeUint16(eocdView, 20, 0);

  const total = offset + centralSize + eocd.length;
  const zip = new Uint8Array(total);
  let cursor = 0;
  for (const part of localParts) {
    zip.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    zip.set(part, cursor);
    cursor += part.length;
  }
  zip.set(eocd, cursor);
  return zip;
}

function toNumber(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function yamlScalar(value: string | number | null | undefined): string {
  if (value == null || value === '') return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (/[:#{}[\],&*?|>!%@`'"]/.test(value) || value !== value.trim() || value === 'null') {
    return JSON.stringify(value);
  }
  return value;
}

function yamlTags(tags: string[] | null | undefined): string {
  const clean = (tags ?? [])
    .map((tag) => tag.trim().replace(/^#/, '').toLowerCase())
    .filter((tag) => tag.length > 0);
  if (clean.length === 0) return '[]';
  return `\n${clean.map((tag) => `  - ${yamlScalar(tag)}`).join('\n')}`;
}

function formatMinutesLabel(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return '—';
  const rounded = Math.round(min);
  const hours = Math.floor(rounded / 60);
  const minutes = rounded % 60;
  if (hours <= 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

function workoutLine(session: WorkoutSession & { sets?: WorkoutSet[] }): string {
  const duration = session.duration_min != null ? `${session.duration_min}m` : '—';
  const volume =
    session.total_volume_lb != null && Number.isFinite(Number(session.total_volume_lb))
      ? `${Math.round(Number(session.total_volume_lb)).toLocaleString()} lb`
      : '—';
  const sets = session.sets?.length ? ` · ${session.sets.length} sets` : '';
  return `- ${session.title} · ${duration} · ${volume}${sets}`;
}

function bulletLines(notes: QuickNoteItem[] | null | undefined): string {
  const lines = (notes ?? [])
    .map((note) => note.text.trim())
    .filter((text) => text.length > 0)
    .map((text) => `- ${text}`);
  return lines.length > 0 ? lines.join('\n') : '- None';
}

function focusTrainingBlock(day: DaySummary): string {
  const lines = [
    `- Focus: ${formatMinutesLabel(day.focusMinutes)}`,
    `- Study: ${formatMinutesLabel(day.studyMinutes)}`,
    `- Tasks completed: ${day.tasksCompletedCount}${
      day.mitCompletedCount > 0 ? ` (${day.mitCompletedCount} MIT)` : ''
    }`,
  ];

  if (day.workoutSessions.length > 0) {
    lines.push('- Workouts:');
    for (const session of day.workoutSessions) {
      lines.push(`  ${workoutLine(session)}`);
    }
  } else {
    lines.push('- Workouts: none');
  }

  if (day.whoopWorkouts.length > 0) {
    lines.push('- WHOOP activities:');
    for (const workout of day.whoopWorkouts) {
      const strain = toNumber(workout.strain);
      const sport = workout.sport_name?.trim() || 'Activity';
      lines.push(`  - ${sport}${strain != null ? ` · strain ${strain.toFixed(1)}` : ''}`);
    }
  }

  return lines.join('\n');
}

/** Obsidian-ready daily note with YAML frontmatter and journal sections. */
export function formatDayAsObsidianMarkdown(day: DaySummary): string {
  const whoop = day.whoop;
  const entry = day.entry;
  const recovery = toNumber(whoop?.recovery_score);
  const hrv = toNumber(whoop?.hrv_rmssd_milli);
  const rhr = toNumber(whoop?.resting_heart_rate);
  const sleep = toNumber(whoop?.sleep_duration_min);
  const strain = toNumber(whoop?.strain);
  const journal = (entry?.journal_markdown ?? '').trim();

  const frontmatter = [
    '---',
    `date: ${day.dayDate}`,
    `recovery: ${recovery != null ? Math.round(recovery) : 'null'}`,
    `hrv_ms: ${hrv != null ? Math.round(hrv) : 'null'}`,
    `rhr_bpm: ${rhr != null ? Math.round(rhr) : 'null'}`,
    `sleep_min: ${sleep != null ? Math.round(sleep) : 'null'}`,
    `strain: ${strain != null ? Number(strain.toFixed(1)) : 'null'}`,
    `water_ml: ${Math.round(day.hydrationMl || 0)}`,
    `day_rating: ${entry?.day_rating ?? 'null'}`,
    `mood: ${yamlScalar(entry?.mood ?? null)}`,
    `energy_level: ${entry?.energy_level ?? 'null'}`,
    `tags: ${yamlTags(entry?.tags)}`,
    '---',
  ].join('\n');

  return [
    frontmatter,
    '',
    '## Quick notes',
    '',
    bulletLines(entry?.quick_notes),
    '',
    '## Journal',
    '',
    journal || '_No journal entry._',
    '',
    '## Focus & Training',
    '',
    focusTrainingBlock(day),
    '',
  ].join('\n');
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function last7DayDates(todayDate: string): string[] {
  const dates: string[] = [];
  const startMs = Date.parse(`${todayDate}T12:00:00Z`);
  for (let i = 6; i >= 0; i -= 1) {
    dates.push(new Date(startMs - i * 86_400_000).toISOString().slice(0, 10));
  }
  return dates;
}

function dayByDate(data: OSPayload): Map<string, DaySummary> {
  return new Map((data.dayArchive ?? []).map((day) => [day.dayDate, day]));
}

function fallbackDay(data: OSPayload, dayDate: string): DaySummary {
  const entry = data.dailyEntries.find((item) => item.day_date === dayDate) ?? null;
  const whoop = data.allHistoryMetrics.find((metric) => metric.day_date === dayDate) ?? null;
  const studySessions = data.studySessions.filter((session) => session.day_date === dayDate);
  const focusMinutes = studySessions.reduce((sum, session) => sum + session.duration_min, 0);
  const tasksCompleted = data.tasks.filter(
    (task) => task.status === 'done' && task.completed_day_date === dayDate,
  );
  const habitLogs = data.habitLogs.filter((log) => log.day_date === dayDate);
  const habitCompletedCount = habitLogs.filter((log) => log.completed === true).length;
  return {
    dayDate,
    whoop,
    whoopWorkouts: data.whoopWorkouts.filter((workout) => workout.start_time.slice(0, 10) === dayDate),
    workoutSessions: data.workoutSessions.filter((session) => session.day_date === dayDate),
    hydrationMl: data.hydration.byDay[dayDate] ?? 0,
    studySessions,
    studyMinutes: focusMinutes,
    focusMinutes,
    tasksCompleted,
    tasksCompletedCount: tasksCompleted.length,
    mitCompletedCount: tasksCompleted.filter((task) => task.is_priority === true).length,
    habitLogs,
    habitCompletedCount,
    habitLoggedCount: habitLogs.length,
    habitCompletionRate:
      habitLogs.length > 0 ? Math.round((habitCompletedCount / habitLogs.length) * 100) / 100 : null,
    entry,
  };
}

/** Compact 7-day Markdown digest for pasting into an external LLM. */
export function formatLast7DaysMarkdown(data: OSPayload): string {
  const dates = last7DayDates(data.todayDate);
  const archive = dayByDate(data);
  const days = dates.map((dayDate) => archive.get(dayDate) ?? fallbackDay(data, dayDate));

  const recoveries = days
    .map((day) => toNumber(day.whoop?.recovery_score))
    .filter((value): value is number => value != null);
  const hrvs = days
    .map((day) => toNumber(day.whoop?.hrv_rmssd_milli))
    .filter((value): value is number => value != null);
  const rhrs = days
    .map((day) => toNumber(day.whoop?.resting_heart_rate))
    .filter((value): value is number => value != null);
  const sleeps = days
    .map((day) => toNumber(day.whoop?.sleep_duration_min))
    .filter((value): value is number => value != null);
  const strains = days
    .map((day) => toNumber(day.whoop?.strain))
    .filter((value): value is number => value != null);

  const avgRecovery = average(recoveries);
  const avgHrv = average(hrvs);
  const avgRhr = average(rhrs);
  const avgSleep = average(sleeps);
  const avgStrain = average(strains);

  const lines = [
    `# MalexOS · Last 7 days`,
    '',
    `${dates[0]} → ${dates[dates.length - 1]}`,
    '',
    '## WHOOP vitals',
    '',
    `- Avg recovery: ${avgRecovery != null ? `${Math.round(avgRecovery)}%` : '—'} (${recoveries.length}d)`,
    `- Avg HRV: ${avgHrv != null ? `${Math.round(avgHrv)} ms` : '—'}`,
    `- Avg RHR: ${avgRhr != null ? `${Math.round(avgRhr)} bpm` : '—'}`,
    `- Avg sleep: ${avgSleep != null ? formatMinutesLabel(avgSleep) : '—'}`,
    `- Avg strain: ${avgStrain != null ? avgStrain.toFixed(1) : '—'}`,
    '',
    '## Days',
    '',
  ];

  for (const day of days) {
    const recovery = toNumber(day.whoop?.recovery_score);
    const hrv = toNumber(day.whoop?.hrv_rmssd_milli);
    const rhr = toNumber(day.whoop?.resting_heart_rate);
    const sleep = toNumber(day.whoop?.sleep_duration_min);
    const strain = toNumber(day.whoop?.strain);
    const journal = (day.entry?.journal_markdown ?? '').trim();
    const mits = day.tasksCompleted.filter((task) => task.is_priority === true);

    lines.push(`### ${day.dayDate}`);
    lines.push('');
    lines.push(
      `- WHOOP: recovery ${recovery != null ? `${Math.round(recovery)}%` : '—'} · HRV ${
        hrv != null ? `${Math.round(hrv)} ms` : '—'
      } · RHR ${rhr != null ? `${Math.round(rhr)} bpm` : '—'} · sleep ${formatMinutesLabel(sleep)} · strain ${
        strain != null ? strain.toFixed(1) : '—'
      }`,
    );
    lines.push(`- Water: ${Math.round(day.hydrationMl || 0)} ml`);
    lines.push(
      `- Check-in: rating ${day.entry?.day_rating ?? '—'} · mood ${day.entry?.mood ?? '—'} · energy ${
        day.entry?.energy_level ?? '—'
      }`,
    );
    lines.push(`- Focus: ${formatMinutesLabel(day.focusMinutes)} · tasks ${day.tasksCompletedCount}`);
    lines.push('- Quick notes:');
    lines.push(bulletLines(day.entry?.quick_notes).replace(/^- /gm, '  - '));
    lines.push('- Journal:');
    lines.push(journal ? journal : '  None');
    lines.push('- Workouts:');
    if (day.workoutSessions.length === 0 && day.whoopWorkouts.length === 0) {
      lines.push('  - None');
    } else {
      for (const session of day.workoutSessions) {
        lines.push(`  ${workoutLine(session)}`);
      }
      for (const workout of day.whoopWorkouts) {
        const workoutStrain = toNumber(workout.strain);
        lines.push(
          `  - ${workout.sport_name?.trim() || 'WHOOP activity'}${
            workoutStrain != null ? ` · strain ${workoutStrain.toFixed(1)}` : ''
          }`,
        );
      }
    }
    lines.push('- MITs:');
    if (mits.length === 0) {
      lines.push('  - None');
    } else {
      for (const task of mits) {
        lines.push(`  - ${task.title}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}
