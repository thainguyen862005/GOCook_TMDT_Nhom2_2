export function vietnamNow(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}`;
}

export function canManageSlot(
  date: string,
  start: string,
  now = vietnamNow(),
): boolean {
  return `${date}T${start.length === 5 ? `${start}:00` : start}` > now;
}

export function nextStartTime(date: string, now: string): string | undefined {
  if (date !== now.slice(0, 10)) return undefined;
  const minutes =
    Number(now.slice(11, 13)) * 60 + Number(now.slice(14, 16)) + 1;
  if (minutes >= 1440) return undefined;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}


export type MinuteRange = { start: number; end: number };
export function minuteOfDay(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}
export function minuteLabel(value: number): string {
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}
export function missingRanges(required: MinuteRange, open: MinuteRange[]): MinuteRange[] {
  const result: MinuteRange[] = [];
  let cursor = required.start;
  for (const slot of [...open].sort((a,b) => a.start-b.start)) {
    if (slot.end <= cursor || slot.start >= required.end) continue;
    if (slot.start > cursor) result.push({start:cursor,end:Math.min(slot.start,required.end)});
    cursor = Math.max(cursor, slot.end);
    if (cursor >= required.end) break;
  }
  if (cursor < required.end) result.push({start:cursor,end:required.end});
  return result;
}
export function rangesOverlap(a: MinuteRange, b: MinuteRange): boolean {
  return a.start < b.end && a.end > b.start;
}
export function bookingDayRange(start: string, end: string, date: string): MinuteRange {
  return {start: start.slice(0,10) < date ? 0 : minuteOfDay(start.slice(11,16)),
    end: end.slice(0,10) > date ? 1440 : minuteOfDay(end.slice(11,16))};
}
