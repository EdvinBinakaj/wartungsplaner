# Wartungsplaner (pp-notification)

Pilotprojekt: Kunden mit dem Datum der letzten Wartung eintragen. Die App
berechnet den nächsten Termin und erinnert **14 Tage vorher**, damit der Kunde
rechtzeitig kontaktiert werden kann.

## Funktionen

- **Kunden anlegen** mit Kontaktdaten, letzter Wartung und Intervall (z.B. jährlich).
- **Übersicht „Jetzt kontaktieren“**: alle Kunden, deren Wartung in ≤ 14 Tagen fällig
  oder überfällig ist.
- **Kontakt mit einem Klick**: WhatsApp oder E-Mail mit fertigem Nachrichtentext, oder anrufen.
- **„Als informiert markieren“**: Kunde rutscht in „Bereits informiert“.
- **„Wartung erledigt“**: trägt die Wartung ein, der nächste Termin wird automatisch neu berechnet.
- **Kalender-Feed** (`/kalender.ics`): alle Termine mit Erinnerung 14 Tage vorher – im
  Handy-Kalender abonnieren, dann kommt die Erinnerung automatisch aufs Handy.
- **Browser-Benachrichtigung** einmal täglich, wenn Termine anstehen (falls erlaubt).

## Starten

```bash
npm install
npm run dev
```

Dann <http://localhost:5173> öffnen.

## Daten

Die Daten liegen in `data/db.json` (nicht im Git). Anderer Speicherort über die
Umgebungsvariable `DATA_FILE`, z.B. auf ein Docker-Volume:

```bash
docker build -t wartungsplaner .
docker run -p 3000:3000 -v wartung-daten:/data -e DATA_FILE=/data/db.json wartungsplaner
```

Das Kalender-Abo funktioniert erst, wenn die App online erreichbar ist (die
`.ics`-Datei kann aber jederzeit heruntergeladen und importiert werden).
