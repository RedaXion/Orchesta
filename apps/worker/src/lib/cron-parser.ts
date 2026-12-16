/**
 * Minimal, deterministic 5-field UTC cron calculator for the `schedules` table.
 * Supports: *, *\/N, single integers, comma lists (e.g. "0,30"), and ranges (e.g. "1-5").
 */

function parseField(field: string, min: number, max: number): Set<number> {
  const values = new Set<number>();
  const parts = field.split(',');

  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed === '*') {
      for (let i = min; i <= max; i++) values.add(i);
      continue;
    }

    const stepMatch = trimmed.match(/^(\*|\d+-\d+)\/(\d+)$/);
    if (stepMatch) {
      const step = Number(stepMatch[2]);
      if (step <= 0) throw new Error(`Invalid cron step: ${part}`);
      let start = min;
      let end = max;
      if (stepMatch[1] !== '*') {
        const [a, b] = stepMatch[1].split('-').map(Number);
        start = a;
        end = b;
      }
      for (let i = start; i <= end; i += step) values.add(i);
      continue;
    }

    const rangeMatch = trimmed.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (a < min || b > max || a > b) throw new Error(`Invalid cron range: ${part}`);
      for (let i = a; i <= b; i++) values.add(i);
      continue;
    }

    const num = Number(trimmed);
    if (!Number.isInteger(num) || num < min || num > max) {
      throw new Error(`Invalid cron value: ${part}`);
    }
    values.add(num);
  }

  return values;
}

export function computeNextRunUtc(cronExpression: string, fromDate: Date = new Date()): string {
  const fields = cronExpression.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(`Cron expression must have 5 fields: "${cronExpression}"`);
  }

  const minutes = parseField(fields[0], 0, 59);
  const hours = parseField(fields[1], 0, 23);
  const doms = parseField(fields[2], 1, 31);
  const months = parseField(fields[3], 1, 12);
  const dows = parseField(fields[4], 0, 6);

  // Start checking from the next whole minute
  const cursor = new Date(fromDate.getTime());
  cursor.setUTCSeconds(0, 0);
  cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);

  // Search up to 366 days ahead (527,040 minutes)
  const maxIterations = 527_040;
  for (let i = 0; i < maxIterations; i++) {
    if (
      months.has(cursor.getUTCMonth() + 1) &&
      doms.has(cursor.getUTCDate()) &&
      dows.has(cursor.getUTCDay()) &&
      hours.has(cursor.getUTCHours()) &&
      minutes.has(cursor.getUTCMinutes())
    ) {
      return cursor.toISOString();
    }
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  }

  throw new Error(`Could not find next run within 1 year for cron: "${cronExpression}"`);
}
