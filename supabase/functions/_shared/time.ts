// Zeitzonen-Hilfen ohne externe Abhängigkeiten (Node + Deno).
// Alle Termine werden als UTC (timestamptz) gespeichert und in
// Europe/Berlin geplant und angezeigt.

export const DEFAULT_TZ = "Europe/Berlin";

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    dtfCache.set(tz, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export type ZonedParts = {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  minutes: number; // Minuten seit Mitternacht
  weekday: number; // 0 = Sonntag … 6 = Samstag (wie working_hours.weekday)
};

export function zonedParts(date: Date, tz = DEFAULT_TZ): ZonedParts {
  const parts: Record<string, string> = {};
  for (const p of dtf(tz).formatToParts(date)) parts[p.type] = p.value;
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${hour}:${parts.minute}`,
    minutes: Number(hour) * 60 + Number(parts.minute),
    weekday: WEEKDAYS[parts.weekday],
  };
}

function offsetMinutes(utcMs: number, tz: string): number {
  const parts: Record<string, string> = {};
  for (const p of dtf(tz).formatToParts(new Date(utcMs))) parts[p.type] = p.value;
  const hour = parts.hour === "24" ? 0 : Number(parts.hour);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hour,
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

/** Lokale Uhrzeit (z.B. 2026-03-29 08:00 in Berlin) → UTC-Date. */
export function zonedToUtc(dateISO: string, time: string, tz = DEFAULT_TZ): Date {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off1 = offsetMinutes(guess, tz);
  let utc = guess - off1 * 60000;
  const off2 = offsetMinutes(utc, tz);
  if (off2 !== off1) utc = guess - off2 * 60000;
  return new Date(utc);
}

export function todayInTz(tz = DEFAULT_TZ, now = new Date()): string {
  return zonedParts(now, tz).date;
}

// ---------- reine Datumsrechnung (YYYY-MM-DD, ohne Zeitzone) ----------

function parseDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
const toISO = (d: Date) => d.toISOString().slice(0, 10);

export function isISODate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    toISO(parseDate(value)) === value
  );
}

export function isTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** 31.01. + 1 Monat = 28./29.02. */
export function addMonths(iso: string, months: number): string {
  const d = parseDate(iso);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return toISO(target);
}

export function addDays(iso: string, days: number): string {
  const d = parseDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toISO(d);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / 86_400_000);
}

export function weekdayOf(iso: string): number {
  return parseDate(iso).getUTCDay();
}

export function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function minutesToTime(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

// ---------- Formatierung (deutsch) ----------

export function formatDateDE(value: string | Date | null | undefined, tz = DEFAULT_TZ): string {
  if (!value) return "–";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-");
    return `${d}.${m}.${y}`;
  }
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: tz,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(value));
}

export function formatTimeDE(value: string | Date, tz = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

export function formatDateTimeDE(value: string | Date | null | undefined, tz = DEFAULT_TZ): string {
  if (!value) return "–";
  return `${formatDateDE(new Date(value), tz)}, ${formatTimeDE(value, tz)} Uhr`;
}

export function formatWeekdayDateDE(value: string | Date, tz = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: tz,
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(typeof value === "string" && value.length === 10 ? zonedToUtc(value, "12:00", tz) : new Date(value));
}
