import type {
  AppointmentStatus,
  HeatingType,
  NotificationChannel,
} from "../../supabase/functions/_shared/types.ts";

export type { AppointmentStatus, HeatingType, NotificationChannel };

export const HEATING_TYPES: Record<HeatingType, string> = {
  gas: "Gasheizung",
  oil: "Ölheizung",
  heat_pump: "Wärmepumpe",
  pellet: "Pelletheizung",
  wood: "Holzheizung",
  electric: "Elektroheizung",
  solar: "Solarthermie",
  hybrid: "Hybridheizung",
  other: "Sonstige",
};

export type Tone = "gray" | "blue" | "indigo" | "amber" | "green" | "red" | "violet";

export const APPOINTMENT_STATUS: Record<AppointmentStatus, { label: string; tone: Tone }> = {
  planned: { label: "Geplant", tone: "blue" },
  confirmed: { label: "Bestätigt", tone: "indigo" },
  in_progress: { label: "In Bearbeitung", tone: "amber" },
  completed: { label: "Abgeschlossen", tone: "green" },
  overdue: { label: "Überfällig", tone: "red" },
  cancelled: { label: "Abgesagt", tone: "gray" },
  rescheduled: { label: "Verschoben", tone: "violet" },
  customer_absent: { label: "Kunde nicht angetroffen", tone: "amber" },
};

export const CHANNELS: Record<NotificationChannel, string> = {
  email: "E-Mail",
  sms: "SMS",
  whatsapp: "WhatsApp",
};

export const NOTIFICATION_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Wird gesendet", tone: "amber" },
  scheduled: { label: "Geplant", tone: "blue" },
  sent: { label: "Gesendet", tone: "green" },
  delivered: { label: "Zugestellt", tone: "green" },
  failed: { label: "Fehlgeschlagen", tone: "red" },
  cancelled: { label: "Abgebrochen", tone: "gray" },
};

export const CALENDAR_SYNC: Record<string, { label: string; tone: Tone }> = {
  synced: { label: "Synchronisiert", tone: "green" },
  pending: { label: "Ausstehend", tone: "gray" },
  failed: { label: "Fehler", tone: "red" },
  deleted: { label: "Entfernt", tone: "gray" },
  not_connected: { label: "Nicht verbunden", tone: "gray" },
};

export const EVENT_KINDS: Record<string, string> = {
  notification: "Benachrichtigung",
  calendar_sync: "Google Kalender",
  scheduling: "Terminplanung",
  automation: "Automatik",
};

export const CUSTOMER_RESPONSE: Record<string, { label: string; tone: Tone }> = {
  confirmed: { label: "Vom Kunden bestätigt", tone: "green" },
  reschedule_requested: { label: "Verschiebung angefragt", tone: "amber" },
  cancel_requested: { label: "Absage mitgeteilt", tone: "red" },
};

export const WEEKDAYS = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
/** Anzeige-Reihenfolge Montag–Sonntag */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const INTERVAL_OPTIONS = [
  { value: 6, label: "Alle 6 Monate" },
  { value: 12, label: "Jährlich" },
  { value: 24, label: "Alle 2 Jahre" },
];

export function intervalLabel(months: number): string {
  const found = INTERVAL_OPTIONS.find((o) => o.value === months);
  return found ? found.label : `Alle ${months} Monate`;
}

export const DEFAULT_CHECKLIST = [
  "Heizungsanlage überprüft",
  "Brenner kontrolliert",
  "Brenner gereinigt",
  "Filter kontrolliert",
  "Filter gewechselt",
  "Wasserdruck kontrolliert",
  "Sicherheitsprüfung durchgeführt",
  "Abgaswerte kontrolliert",
  "Dichtheit überprüft",
];

export const INTEGRATION_LABELS: Record<"resend" | "twilio" | "whatsapp" | "google_calendar", string> = {
  resend: "E-Mail (Resend)",
  twilio: "SMS (Twilio)",
  whatsapp: "WhatsApp Business",
  google_calendar: "Google Kalender",
};
