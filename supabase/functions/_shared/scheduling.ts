// Freie Zeitslots finden – reine Logik, ohne Datenbankzugriff.
import {
  addDays,
  DEFAULT_TZ,
  minutesToTime,
  timeToMinutes,
  weekdayOf,
  zonedToUtc,
} from "./time.ts";
import type { WorkingHours } from "./types.ts";

export type Interval = { start: number; end: number; label?: string }; // UTC ms

/** Standard, falls keine Arbeitszeiten hinterlegt sind: Mo–Fr 08:00–16:30, Pause 12:00–12:30. */
export const DEFAULT_WORKING_HOURS: Omit<WorkingHours, "id">[] = [1, 2, 3, 4, 5].flatMap(
  (weekday) => [
    { weekday, start_time: "08:00", end_time: "16:30", is_available: true, employee_id: null },
    { weekday, start_time: "12:00", end_time: "12:30", is_available: false, employee_id: null },
  ],
);

// ---------- Gesetzliche Feiertage (bundesweit) ----------

function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function germanHolidays(year: number): Map<string, string> {
  const easter = easterSunday(year);
  return new Map([
    [`${year}-01-01`, "Neujahr"],
    [addDays(easter, -2), "Karfreitag"],
    [addDays(easter, 1), "Ostermontag"],
    [`${year}-05-01`, "Tag der Arbeit"],
    [addDays(easter, 39), "Christi Himmelfahrt"],
    [addDays(easter, 50), "Pfingstmontag"],
    [`${year}-10-03`, "Tag der Deutschen Einheit"],
    [`${year}-12-25`, "1. Weihnachtstag"],
    [`${year}-12-26`, "2. Weihnachtstag"],
  ]);
}

export function holidayName(dateISO: string): string | undefined {
  return germanHolidays(Number(dateISO.slice(0, 4))).get(dateISO);
}

// ---------- Slot-Suche ----------

export type SlotSearch = {
  fromDate: string; // erster möglicher Tag (YYYY-MM-DD, lokal)
  toDate: string; // letzter möglicher Tag
  durationMinutes: number;
  workingHours: Omit<WorkingHours, "id">[];
  busy: Interval[]; // bestehende Termine, blockierte Zeiten, Google-Termine
  notBefore: number; // UTC ms – frühester Start (z.B. jetzt + 24 h)
  stepMinutes?: number;
  bufferMinutes?: number; // Fahrzeit zwischen Terminen
  tz?: string;
  skipHolidays?: boolean;
};

export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Verfügbare Zeitfenster eines Tages (Arbeitszeit minus Pausen), in Minuten. */
export function dayWindows(
  weekday: number,
  workingHours: Omit<WorkingHours, "id">[],
): Array<[number, number]> {
  const rows = workingHours.filter((w) => w.weekday === weekday && !w.employee_id);
  let windows: Array<[number, number]> = rows
    .filter((w) => w.is_available)
    .map((w) => [timeToMinutes(w.start_time.slice(0, 5)), timeToMinutes(w.end_time.slice(0, 5))]);
  for (const brk of rows.filter((w) => !w.is_available)) {
    const bs = timeToMinutes(brk.start_time.slice(0, 5));
    const be = timeToMinutes(brk.end_time.slice(0, 5));
    windows = windows.flatMap(([s, e]): Array<[number, number]> => {
      if (be <= s || bs >= e) return [[s, e]];
      const parts: Array<[number, number]> = [];
      if (bs > s) parts.push([s, bs]);
      if (be < e) parts.push([be, e]);
      return parts;
    });
  }
  return windows.sort((a, b) => a[0] - b[0]);
}

export function findFreeSlot(opts: SlotSearch): { start: Date; end: Date } | null {
  const tz = opts.tz ?? DEFAULT_TZ;
  const step = opts.stepMinutes ?? 30;
  const buffer = opts.bufferMinutes ?? 0;
  const hours = opts.workingHours.length > 0 ? opts.workingHours : DEFAULT_WORKING_HOURS;
  const skipHolidays = opts.skipHolidays ?? true;

  for (let day = opts.fromDate; day <= opts.toDate; day = addDays(day, 1)) {
    if (skipHolidays && holidayName(day)) continue;
    for (const [ws, we] of dayWindows(weekdayOf(day), hours)) {
      for (let m = ws; m + opts.durationMinutes <= we; m += step) {
        const start = zonedToUtc(day, minutesToTime(m), tz);
        const end = new Date(start.getTime() + opts.durationMinutes * 60000);
        if (start.getTime() < opts.notBefore) continue;
        const candidate = {
          start: start.getTime() - buffer * 60000,
          end: end.getTime() + buffer * 60000,
        };
        if (opts.busy.some((b) => overlaps(candidate, b))) continue;
        return { start, end };
      }
    }
  }
  return null;
}

/** Prüft, ob ein konkreter Termin mit belegten Zeiten kollidiert. */
export function findConflicts(slot: Interval, busy: Interval[]): Interval[] {
  return busy.filter((b) => overlaps(slot, b));
}
