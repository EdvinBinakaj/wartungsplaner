// Gemeinsame Logik für Wartungsintervalle (läuft auf Server und im Browser).

/** Wie viele Tage vor dem Fälligkeitstermin erinnert wird. */
export const REMINDER_DAYS = 14;

export const TIME_ZONE = "Europe/Berlin";

export type DueStatus = "none" | "overdue" | "due" | "ok";

/** Heutiges Datum als YYYY-MM-DD in deutscher Zeitzone. */
export function todayISO(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function parse(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toISO(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function isISODate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return toISO(parse(value)) === value;
}

/** Monate addieren; 31.01. + 1 Monat = 28./29.02. (kein Überlauf in den März). */
export function addMonths(iso: string, months: number): string {
  const d = parse(iso);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return toISO(target);
}

export function addDays(iso: string, days: number): string {
  const d = parse(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toISO(d);
}

/** Tage von `from` bis `to` (positiv, wenn `to` in der Zukunft liegt). */
export function daysBetween(from: string, to: string): number {
  return Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000);
}

export function computeDue(
  lastDate: string | null,
  intervalMonths: number,
  today: string,
): { nextDue: string | null; daysLeft: number | null; status: DueStatus } {
  if (!lastDate) return { nextDue: null, daysLeft: null, status: "none" };
  const nextDue = addMonths(lastDate, intervalMonths);
  const daysLeft = daysBetween(today, nextDue);
  const status: DueStatus =
    daysLeft < 0 ? "overdue" : daysLeft <= REMINDER_DAYS ? "due" : "ok";
  return { nextDue, daysLeft, status };
}

export function formatDate(iso: string | null): string {
  if (!iso) return "–";
  return new Intl.DateTimeFormat("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(parse(iso));
}

export function relativeDays(daysLeft: number | null): string {
  if (daysLeft === null) return "Noch keine Wartung eingetragen";
  if (daysLeft === 0) return "heute fällig";
  if (daysLeft === 1) return "morgen fällig";
  if (daysLeft > 1) return `in ${daysLeft} Tagen fällig`;
  if (daysLeft === -1) return "seit 1 Tag überfällig";
  return `seit ${-daysLeft} Tagen überfällig`;
}

export function intervalLabel(months: number): string {
  if (months % 12 === 0) {
    const years = months / 12;
    return years === 1 ? "jährlich" : `alle ${years} Jahre`;
  }
  return months === 1 ? "monatlich" : `alle ${months} Monate`;
}

// ---------- Kontakt-Vorlagen ----------

export function reminderMessage(name: string, contactPerson: string, nextDue: string): string {
  const greeting = contactPerson ? `Hallo ${contactPerson}` : `Hallo`;
  return (
    `${greeting},\n\n` +
    `die nächste Wartung für ${name} steht am ${formatDate(nextDue)} an. ` +
    `Wann passt es Ihnen für einen Termin?\n\n` +
    `Viele Grüße`
  );
}

/** Telefonnummer für wa.me: nur Ziffern, deutsche Vorwahl ergänzen. */
export function phoneForWhatsApp(phone: string): string | null {
  const trimmed = phone.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  if (trimmed.startsWith("+")) return digits;
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return "49" + digits.slice(1);
  return digits;
}

export function whatsAppLink(phone: string, text: string): string | null {
  const number = phoneForWhatsApp(phone);
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : null;
}

export function mailLink(email: string, subject: string, body: string): string | null {
  if (!email.trim()) return null;
  return `mailto:${email.trim()}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function telLink(phone: string): string | null {
  const cleaned = phone.replace(/[^\d+]/g, "");
  return cleaned ? `tel:${cleaned}` : null;
}
