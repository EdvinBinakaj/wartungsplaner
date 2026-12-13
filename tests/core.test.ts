// Unit-Tests für den gemeinsamen Kern (Zeitzonen, Planung, Vorlagen, Links).
// Ausführen: npm test
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { confirmationToken, readCoreEnv, sha256Hex } from "../supabase/functions/_shared/config.ts";
import { searchWindow } from "../supabase/functions/_shared/automation.ts";
import { toE164 } from "../supabase/functions/_shared/providers.ts";
import { DEFAULT_WORKING_HOURS, dayWindows, findConflicts, findFreeSlot, germanHolidays } from "../supabase/functions/_shared/scheduling.ts";
import { renderTemplate } from "../supabase/functions/_shared/templates.ts";
import { addMonths, zonedParts, zonedToUtc } from "../supabase/functions/_shared/time.ts";

const at = (iso: string) => Date.parse(iso);

describe("Zeitzone Europe/Berlin", () => {
  it("rechnet Sommer- und Winterzeit korrekt um", () => {
    assert.equal(zonedToUtc("2026-07-01", "08:00").toISOString(), "2026-07-01T06:00:00.000Z");
    assert.equal(zonedToUtc("2026-12-15", "08:00").toISOString(), "2026-12-15T07:00:00.000Z");
    assert.equal(zonedToUtc("2026-03-29", "08:00").toISOString(), "2026-03-29T06:00:00.000Z");
  });
  it("liefert das lokale Datum an der Tagesgrenze", () => {
    assert.equal(zonedParts(new Date("2026-12-13T23:30:00Z")).date, "2026-12-14");
    assert.equal(zonedParts(new Date("2026-12-14T08:00:00Z")).weekday, 1);
  });
  it("addiert Monate mit Monatsende", () => {
    assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
    assert.equal(addMonths("2026-06-15", 12), "2027-06-15");
  });
});

describe("Terminplanung", () => {
  it("kennt bundesweite Feiertage", () => {
    assert.equal(germanHolidays(2027).get("2027-03-26"), "Karfreitag");
    assert.ok(germanHolidays(2026).has("2026-12-25"));
  });
  it("schneidet Pausen aus der Arbeitszeit", () => {
    assert.deepEqual(dayWindows(1, DEFAULT_WORKING_HOURS), [[480, 720], [750, 990]]);
    assert.deepEqual(dayWindows(0, DEFAULT_WORKING_HOURS), []);
  });
  it("findet den nächsten freien Termin nach einem belegten", () => {
    const busy = [{ start: at("2026-12-14T07:00:00Z"), end: at("2026-12-14T08:30:00Z") }];
    const s = findFreeSlot({ fromDate: "2026-12-14", toDate: "2026-12-20", durationMinutes: 90, workingHours: [], busy, notBefore: 0 });
    assert.equal(s?.start.toISOString(), "2026-12-14T08:30:00.000Z");
  });
  it("überspringt Feiertage und Wochenenden", () => {
    const s = findFreeSlot({ fromDate: "2026-12-25", toDate: "2026-12-31", durationMinutes: 90, workingHours: [], busy: [], notBefore: 0 });
    assert.equal(s?.start.toISOString(), "2026-12-28T07:00:00.000Z");
  });
  it("legt Termine nicht über die Mittagspause", () => {
    const busy = [{ start: at("2026-12-14T07:00:00Z"), end: at("2026-12-14T09:30:00Z") }];
    const s = findFreeSlot({ fromDate: "2026-12-14", toDate: "2026-12-14", durationMinutes: 90, workingHours: [], busy, notBefore: 0 });
    // 10:30–12:00 passt noch vor die Pause (12:00–12:30)
    assert.equal(s?.start.toISOString(), "2026-12-14T09:30:00.000Z");
    const busy2 = [{ start: at("2026-12-14T07:00:00Z"), end: at("2026-12-14T10:00:00Z") }];
    const s2 = findFreeSlot({ fromDate: "2026-12-14", toDate: "2026-12-14", durationMinutes: 90, workingHours: [], busy: busy2, notBefore: 0 });
    assert.equal(s2?.start.toISOString(), "2026-12-14T11:30:00.000Z"); // 12:30 lokal
  });
  it("berücksichtigt eigene Arbeitszeiten und notBefore", () => {
    const hours = [{ weekday: 2, start_time: "13:00", end_time: "17:00", is_available: true, employee_id: null }];
    const s = findFreeSlot({ fromDate: "2026-12-14", toDate: "2026-12-20", durationMinutes: 60, workingHours: hours, busy: [], notBefore: at("2026-12-15T13:00:00Z") });
    assert.equal(s?.start.toISOString(), "2026-12-15T13:00:00.000Z"); // Di 14:00 lokal
  });
  it("gibt null zurück, wenn nichts passt", () => {
    assert.equal(findFreeSlot({ fromDate: "2026-12-14", toDate: "2026-12-14", durationMinutes: 600, workingHours: [], busy: [], notBefore: 0 }), null);
  });
  it("erkennt Konflikte", () => {
    const busy = [{ start: at("2026-12-14T07:00:00Z"), end: at("2026-12-14T08:00:00Z"), label: "Termin" }];
    assert.equal(findConflicts({ start: at("2026-12-14T07:30:00Z"), end: at("2026-12-14T09:00:00Z") }, busy).length, 1);
    assert.equal(findConflicts({ start: at("2026-12-14T08:00:00Z"), end: at("2026-12-14T09:00:00Z") }, busy).length, 0);
  });
  it("sucht im Fenster um die Fälligkeit", () => {
    assert.deepEqual(searchWindow("2027-01-20", "2026-12-13"), { from: "2027-01-10", to: "2027-02-10" });
    const overdue = searchWindow("2026-11-01", "2026-12-13");
    assert.equal(overdue.from, "2026-12-14");
  });
});

describe("Vorlagen & Links", () => {
  it("ersetzt Platzhalter und nutzt eigene Vorlagen", () => {
    const vars = { kunde: "Max Muster", anrede: "Guten Tag Max Muster", datum: "14.12.2026", uhrzeit: "08:00", adresse: "", anlage: "", firma: "Firma", telefon: "", link: "https://x/t/abc", naechster_termin: "", details: "" };
    const def = renderTemplate("customer.appointment_created", vars, {});
    assert.match(def.subject, /14\.12\.2026/);
    assert.doesNotMatch(def.body, /\{\{/);
    const own = renderTemplate("customer.appointment_created", vars, { "customer.appointment_created": { subject: "Hallo {{kunde}}" } });
    assert.equal(own.subject, "Hallo Max Muster");
  });
  it("erzeugt nicht erratbare, stabile Bestätigungslinks", async () => {
    const env = readCoreEnv((k) => ({ LINK_SECRET: "test-secret-1234567890" })[k]);
    const a = await confirmationToken(env, "00000000-0000-0000-0000-000000000001");
    const b = await confirmationToken(env, "00000000-0000-0000-0000-000000000001");
    const c = await confirmationToken(env, "00000000-0000-0000-0000-000000000002");
    assert.equal(a, b);
    assert.notEqual(a, c);
    assert.ok(a.length >= 40 && /^[A-Za-z0-9_-]+$/.test(a));
    assert.equal((await sha256Hex(a)).length, 64);
  });
  it("normalisiert deutsche Telefonnummern", () => {
    assert.equal(toE164("0171 1234567"), "+491711234567");
    assert.equal(toE164("+49 (171) 1234-567"), "+491711234567");
    assert.equal(toE164("abc"), null);
  });
});
