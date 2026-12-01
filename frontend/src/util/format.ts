export function money(value: number | string | null | undefined): string {
  const amount = Number(value ?? 0);
  return `${new Intl.NumberFormat('vi-VN').format(amount)}đ`;
}

export function dateTime(value: string | number | Date | readonly number[] | null | undefined): string {
  if (!value) return '—';
  // Jackson LocalDateTime arrays represent wall time, not UTC timestamps.
  const local = Array.isArray(value) ? value : null;
  if (local) {
    const [year, month, day, hour = 0, minute = 0] = local;
    if (local.length < 3 || ![year, month, day, hour, minute].every(Number.isInteger)
      || month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59) return '—';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(day)}/${pad(month)}/${year} – ${pad(hour)}:${pad(minute)}`;
  }
  // ISO without an offset is the same Vietnam wall time returned by the order API.
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value);
    if (match) return `${match[3]}/${match[2]}/${match[1]} – ${match[4]}:${match[5]}`;
  }
  const date = new Date(value as string | number | Date);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

export function initials(name = ''): string {
  return name.trim().split(/\s+/).slice(-2).map((part) => part[0]?.toUpperCase()).join('') || '--';
}

/** Workflow API may return ISO strings or Unix timestamps encoded as strings. */
export function requestDate(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const raw = String(value).trim();
  const numeric = /^\d{10,13}$/.test(raw) ? Number(raw) : null;
  const input = numeric === null ? raw : numeric < 100_000_000_000 ? numeric * 1000 : numeric;
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
}
