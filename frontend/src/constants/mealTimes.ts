// All service schedules are wall-clock times in Vietnam (UTC+07:00).
export function normalizeMealTime(value: string | null): string {
  return value && value.length === 5 && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : '';
}

export function vietnamToday(now = Date.now()): string {
  return new Date(now + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function isFutureMealSchedule(date: string, time: string, now = Date.now()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !normalizeMealTime(time)) return false;
  const midnight = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date) return false;
  return Date.parse(`${date}T${time}:00+07:00`) > now;
}
