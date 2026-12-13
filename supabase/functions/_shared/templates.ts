// Nachrichtenvorlagen (deutsch). Können pro Betrieb in
// notification_preferences.templates überschrieben werden.

export type TemplateKey =
  | "customer.appointment_created"
  | "customer.appointment_changed"
  | "customer.appointment_cancelled"
  | "customer.appointment_reminder"
  | "customer.maintenance_completed"
  | "customer.followup_created"
  | "technician.appointment_created"
  | "technician.appointment_changed"
  | "technician.appointment_reminder"
  | "technician.scheduling_failed"
  | "technician.calendar_sync_failed"
  | "technician.customer_response"
  | "technician.notification_failed";

export type Template = { label: string; subject: string; body: string };

export const PLACEHOLDERS: Record<string, string> = {
  "{{kunde}}": "Name des Kunden",
  "{{anrede}}": "Begrüßung, z.B. „Guten Tag Herr Müller“",
  "{{datum}}": "Datum des Termins",
  "{{uhrzeit}}": "Uhrzeit des Termins",
  "{{adresse}}": "Adresse des Kunden",
  "{{anlage}}": "Heizungsanlage",
  "{{firma}}": "Ihr Firmenname",
  "{{telefon}}": "Ihre Telefonnummer",
  "{{link}}": "Link zur Terminbestätigung",
  "{{naechster_termin}}": "Nächster Wartungstermin",
  "{{details}}": "Zusätzliche Details",
};

export const DEFAULT_TEMPLATES: Record<TemplateKey, Template> = {
  "customer.appointment_created": {
    label: "Kunde: Neuer Wartungstermin",
    subject: "Ihr Wartungstermin am {{datum}}",
    body:
      "{{anrede}},\n\nfür die Wartung Ihrer Heizungsanlage ({{anlage}}) haben wir folgenden Termin eingeplant:\n\n" +
      "{{datum}}, {{uhrzeit}} Uhr\n{{adresse}}\n\n" +
      "Bitte bestätigen Sie den Termin oder teilen Sie uns mit, falls er nicht passt:\n{{link}}\n\n" +
      "Viele Grüße\n{{firma}}\n{{telefon}}",
  },
  "customer.appointment_changed": {
    label: "Kunde: Termin geändert",
    subject: "Ihr Wartungstermin wurde verschoben: {{datum}}",
    body:
      "{{anrede}},\n\nIhr Wartungstermin wurde geändert. Neuer Termin:\n\n{{datum}}, {{uhrzeit}} Uhr\n{{adresse}}\n\n" +
      "Bitte bestätigen Sie den neuen Termin:\n{{link}}\n\nViele Grüße\n{{firma}}\n{{telefon}}",
  },
  "customer.appointment_cancelled": {
    label: "Kunde: Termin abgesagt",
    subject: "Ihr Wartungstermin am {{datum}} entfällt",
    body:
      "{{anrede}},\n\nder Wartungstermin am {{datum}} um {{uhrzeit}} Uhr findet leider nicht statt. " +
      "Wir melden uns mit einem neuen Terminvorschlag.\n\nViele Grüße\n{{firma}}\n{{telefon}}",
  },
  "customer.appointment_reminder": {
    label: "Kunde: Erinnerung vor dem Termin",
    subject: "Erinnerung: Heizungswartung am {{datum}}",
    body:
      "{{anrede}},\n\nwir möchten Sie an die Wartung Ihrer Heizungsanlage erinnern:\n\n{{datum}}, {{uhrzeit}} Uhr\n{{adresse}}\n\n" +
      "Bitte sorgen Sie dafür, dass die Anlage frei zugänglich ist.\nTermin bestätigen oder verschieben: {{link}}\n\n" +
      "Viele Grüße\n{{firma}}\n{{telefon}}",
  },
  "customer.maintenance_completed": {
    label: "Kunde: Wartung abgeschlossen",
    subject: "Wartung Ihrer Heizungsanlage abgeschlossen",
    body:
      "{{anrede}},\n\ndie Wartung Ihrer Heizungsanlage ({{anlage}}) am {{datum}} ist abgeschlossen. " +
      "Das Wartungsprotokoll finden Sie im Anhang.\n\n{{naechster_termin}}\n\nVielen Dank für Ihr Vertrauen!\n{{firma}}\n{{telefon}}",
  },
  "customer.followup_created": {
    label: "Kunde: Nächster Wartungstermin",
    subject: "Ihr nächster Wartungstermin: {{datum}}",
    body:
      "{{anrede}},\n\nIhre nächste Heizungswartung ist für {{datum}} um {{uhrzeit}} Uhr eingeplant.\n" +
      "Termin bestätigen oder verschieben: {{link}}\n\nViele Grüße\n{{firma}}\n{{telefon}}",
  },
  "technician.appointment_created": {
    label: "Handwerker: Neuer Termin",
    subject: "Neuer Wartungstermin: {{kunde}} am {{datum}}",
    body: "Neuer Wartungstermin{{details}}:\n\n{{kunde}}\n{{datum}}, {{uhrzeit}} Uhr\n{{adresse}}\nAnlage: {{anlage}}",
  },
  "technician.appointment_changed": {
    label: "Handwerker: Termin geändert",
    subject: "Termin geändert: {{kunde}} am {{datum}}",
    body: "Ein Wartungstermin wurde geändert{{details}}:\n\n{{kunde}}\n{{datum}}, {{uhrzeit}} Uhr\n{{adresse}}",
  },
  "technician.appointment_reminder": {
    label: "Handwerker: Erinnerung",
    subject: "Erinnerung: Wartung bei {{kunde}} am {{datum}}",
    body: "Anstehende Wartung:\n\n{{kunde}}\n{{datum}}, {{uhrzeit}} Uhr\n{{adresse}}\nAnlage: {{anlage}}",
  },
  "technician.scheduling_failed": {
    label: "Handwerker: Terminplanung fehlgeschlagen",
    subject: "Terminplanung erforderlich: {{kunde}}",
    body:
      "Für {{kunde}} ({{anlage}}) ist eine Wartung fällig, es wurde aber kein freier Termin gefunden.\n" +
      "{{details}}\n\nBitte planen Sie den Termin manuell.",
  },
  "technician.calendar_sync_failed": {
    label: "Handwerker: Kalender-Sync fehlgeschlagen",
    subject: "Google Kalender: Synchronisierung fehlgeschlagen",
    body: "Der Termin bei {{kunde}} am {{datum}} konnte nicht mit Google Kalender synchronisiert werden.\n{{details}}",
  },
  "technician.customer_response": {
    label: "Handwerker: Antwort des Kunden",
    subject: "{{kunde}}: {{details}}",
    body: "{{kunde}} hat auf den Termin am {{datum}} um {{uhrzeit}} Uhr reagiert: {{details}}",
  },
  "technician.notification_failed": {
    label: "Handwerker: Versand fehlgeschlagen",
    subject: "Benachrichtigung an {{kunde}} fehlgeschlagen",
    body: "Eine Nachricht an {{kunde}} konnte nicht zugestellt werden.\n{{details}}",
  },
};

export function renderTemplate(
  key: TemplateKey,
  vars: Record<string, string>,
  overrides: Record<string, { subject?: string; body?: string }> = {},
): { subject: string; body: string } {
  const base = DEFAULT_TEMPLATES[key];
  const o = overrides[key] ?? {};
  const fill = (s: string) =>
    s.replace(/\{\{(\w+)\}\}/g, (_, name: string) => vars[name] ?? "").replace(/\n{3,}/g, "\n\n");
  return {
    subject: fill(o.subject?.trim() || base.subject).replace(/\s+/g, " ").trim(),
    body: fill(o.body?.trim() || base.body).trim(),
  };
}
