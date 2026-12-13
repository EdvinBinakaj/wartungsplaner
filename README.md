# Wartungsmanager – Heizungswartung digital

Webanwendung für Heizungsbetriebe: Kunden und Anlagen verwalten, fällige Wartungen
automatisch einplanen, Kunden informieren (E-Mail, SMS, WhatsApp – nur mit Einwilligung),
Wartungen mit Checkliste, Fotos und Unterschrift abschließen und als PDF dokumentieren.

**Stack:** React Router 8 (SSR, Loader/Actions), TypeScript, Tailwind CSS, Supabase
(Postgres + RLS, Auth, Storage, Edge Functions, Cron), Google Calendar API, Resend, Twilio,
WhatsApp Business Cloud API.

## Schnellstart

```bash
npm install
cp .env.example .env      # Werte eintragen (siehe unten)
npm run dev               # http://localhost:5173
```

### Umgebungsvariablen

Pflicht (in `.env`, wird nie eingecheckt):

| Variable | Bedeutung |
| --- | --- |
| `SUPABASE_URL` | Projekt-URL `https://<ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable Key – für Anfragen im Namen des eingeloggten Nutzers (RLS) |
| `SUPABASE_SECRET_KEY` | Secret Key – **nur serverseitig** (Automatik, Versand, Signed URLs, Google-Tokens) |

Optional – ohne sie ist der jeweilige Kanal deaktiviert, es wird **nie** ein Versand vorgetäuscht:

| Variable | Zweck |
| --- | --- |
| `APP_URL` | Öffentliche Adresse der App (Links in Nachrichten, Google-Redirect). Standard `http://localhost:5173` |
| `LINK_SECRET` | Geheimnis für Kunden-Bestätigungslinks (min. 32 Zeichen). Lokal optional (Fallback: Secret Key), **für die Edge Function Pflicht** – in `.env` und als Supabase-Secret denselben Wert setzen |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | E-Mail-Versand (Absender muss in Resend verifiziert sein) |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | SMS |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp Cloud API |
| `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANGUAGE` | Genehmigte Vorlage (ein Textparameter) für Erstkontakt außerhalb des 24-h-Fensters |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Kalender (OAuth) |
| `CRON_SECRET` | Schutz der Edge Function `automation` |

Fehlende Pflichtwerte zeigt die App als verständliche Fehlerseite an; fehlende optionale
Werte erscheinen unter *Einstellungen → Integrationen*.

## Supabase einrichten

Die bestehenden Tabellen werden **nicht** neu angelegt. Alle Änderungen sind additiv.

1. **Migration** `supabase/migrations/20261213120000_app_foundation.sql` im SQL-Editor ausführen
   (neue Spalten, Hilfstabellen `manual_tasks`, `system_events`, `automation_runs`,
   `integration_secrets`, Indizes für Idempotenz, RLS-Policies).
2. **Auth → URL Configuration:** Site URL = `APP_URL`; Redirect URLs:
   `http://localhost:5173/auth/confirm` (und die Produktions-URL).
3. **Edge Function deployen** (für die Automatik im Hintergrund):

   ```bash
   npx supabase login
   npx supabase link --project-ref <PROJECT_REF>
   npx supabase secrets set CRON_SECRET=<zufälliger-wert> LINK_SECRET=<wie-in-.env> APP_URL=https://… RESEND_API_KEY=… # usw.
   npx supabase functions deploy automation --no-verify-jwt
   ```

   `SUPABASE_URL` und `SUPABASE_SERVICE_ROLE_KEY` stellt Supabase der Function automatisch bereit.
4. **Zeitplan:** In `supabase/migrations/20261213130000_cron_automation.sql` die Platzhalter
   `<PROJECT_REF>` und `<CRON_SECRET>` ersetzen und im SQL-Editor ausführen. Die Automatik
   läuft dann alle 15 Minuten (das Geheimnis liegt im Supabase Vault).

## Integrationen

- **Google Kalender:** In der Google Cloud Console einen OAuth-Client (Webanwendung) anlegen,
  Calendar API aktivieren, Redirect-URI `<APP_URL>/einstellungen/google/callback`. Danach
  *Einstellungen → Integrationen → Mit Google Kalender verbinden*. Termine werden mit eigener
  Event-ID angelegt (keine Duplikate), Belegungen aus Google fließen in die Planung ein,
  Änderungen in Google werden übernommen. Ein Etag-Vergleich verhindert Sync-Schleifen.
  Tokens liegen nur in `integration_secrets` (ohne RLS-Policy → nur serverseitig lesbar).
- **WhatsApp:** Vorlage mit einem Textparameter (`{{1}}`) in Meta genehmigen lassen und als
  `WHATSAPP_TEMPLATE_NAME` setzen.

## Funktionsweise der Automatik

Pro Betrieb und Lauf (Cron oder *Automatik jetzt ausführen*):

1. Änderungen aus Google Kalender übernehmen.
2. Vergangene, nicht abgeschlossene Termine als überfällig markieren.
3. Für jeden aktiven Wartungsplan innerhalb der Vorlaufzeit (Standard 30 Tage) einen freien
   Termin suchen – Arbeitszeiten, Pausen, Sperrzeiten, Feiertage, bestehende Termine und
   Google-Belegung werden berücksichtigt. Ohne freien Termin → *Terminplanung erforderlich*.
4. Erinnerungen versenden, fehlgeschlagene Nachrichten mit Backoff erneut versuchen.

Idempotenz: eindeutige Indizes auf `(maintenance_plan_id, period_due_date)`,
`idempotency_key` und Dedupe-Schlüssel für Nachrichten/Aufgaben – mehrfache oder parallele
Läufe erzeugen keine doppelten Termine oder Nachrichten.

## Sicherheit & Datenschutz

- Nutzeranfragen laufen mit Publishable Key + Session über RLS; der Secret Key wird nur in
  `*.server.ts` und im Kern (`supabase/functions/_shared`) verwendet und gelangt nie ins
  Browser-Bundle.
- Dateien liegen im privaten Bucket `maintenance-files` unter `<user_id>/…` und werden nur
  über kurzlebige Signed URLs ausgeliefert.
- Kunden-Links (`/t/<token>`) sind HMAC-signiert; gespeichert ist nur der SHA-256-Hash. Eine
  Verschiebungs- oder Absageanfrage ändert den Termin **nicht** – das entscheidet der Betrieb.
- Versand nur über Kanäle mit dokumentierter Einwilligung (Zeitstempel); sonst wird eine
  manuelle Aufgabe angelegt. DSGVO-Export (gesamt oder je Kunde) und vollständige Löschung
  unter *Einstellungen → Datenschutz* bzw. in der Kundenakte.

## Tests & Skripte

```bash
npm run typecheck                                   # TypeScript
npm test                                            # Unit-Tests (Zeitzonen, Planung, Vorlagen, Links)
npm run smoke -- http://localhost:5173              # alle Seiten mit Testbenutzer abrufen
npm run test:e2e -- http://localhost:5173           # kompletter Ablauf inkl. Idempotenz, RLS, PDF
npm run import:pilot -- <login-email>               # Probelauf Import aus data/db.json
npm run import:pilot -- <login-email> --schreiben   # Import ausführen
```

`smoke` und `test:e2e` benötigen `.test-users.local.json` (nicht eingecheckt) mit zwei
Testkonten: `[{"email": "...", "password": "..."}, …]`. Der E2E-Test legt Testdaten an und
löscht sie am Ende wieder.
