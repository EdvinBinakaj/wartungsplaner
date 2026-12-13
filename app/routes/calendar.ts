// Kalender-Feed: Jeder nächste Wartungstermin als ganztägiger Termin
// mit Erinnerung 14 Tage vorher. Kann heruntergeladen oder (wenn die App
// online erreichbar ist) im Handy-Kalender abonniert werden.
import type { Route } from "./+types/calendar";
import { listCustomers } from "~/lib/db.server";
import { REMINDER_DAYS, addDays } from "~/lib/maintenance";

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/** Zeilen nach RFC 5545 auf 75 Oktette umbrechen. */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let size = 0;
  for (const ch of line) {
    const len = new TextEncoder().encode(ch).length;
    if (size + len > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += ch;
    size += len;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

const compact = (iso: string) => iso.replace(/-/g, "");

export async function loader({ request }: Route.LoaderArgs) {
  const customers = await listCustomers();
  const origin = new URL(request.url).origin;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//pp-notification//Wartungsplaner//DE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Wartungstermine",
    "X-WR-TIMEZONE:Europe/Berlin",
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
  ];

  for (const c of customers) {
    if (!c.nextDue) continue;
    const description = [
      c.contactPerson && `Ansprechpartner: ${c.contactPerson}`,
      c.phone && `Telefon: ${c.phone}`,
      c.email && `E-Mail: ${c.email}`,
      c.address && `Adresse: ${c.address}`,
      `${origin}/kunden/${c.id}`,
    ]
      .filter(Boolean)
      .join("\n");

    lines.push(
      "BEGIN:VEVENT",
      `UID:${c.id}-${c.nextDue}@pp-notification`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(c.nextDue)}`,
      `DTEND;VALUE=DATE:${compact(addDays(c.nextDue, 1))}`,
      `SUMMARY:${escapeText(`Wartung fällig: ${c.name}`)}`,
      `DESCRIPTION:${escapeText(description)}`,
      ...(c.address ? [`LOCATION:${escapeText(c.address)}`] : []),
      `URL:${origin}/kunden/${c.id}`,
      "TRANSP:TRANSPARENT",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeText(`In ${REMINDER_DAYS} Tagen Wartung bei ${c.name} – Kunden kontaktieren`)}`,
      `TRIGGER:-P${REMINDER_DAYS}D`,
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");

  return new Response(lines.map(fold).join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="wartungstermine.ics"',
      "Cache-Control": "no-store",
    },
  });
}
