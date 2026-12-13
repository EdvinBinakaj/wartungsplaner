import { CalendarOff, Clock, Plus, Trash2, Users } from "lucide-react";
import { Fragment, useState } from "react";
import { Form, useFetcher, useNavigation } from "react-router";

import type { Route } from "./+types/working-hours";
import { Button } from "~/components/ui/button";
import { Alert, Badge, Card, CardHeader, EmptyState } from "~/components/ui/display";
import { inputClass, TextField } from "~/components/ui/form";
import { ActionButton } from "~/components/ui/interactive";
import { audit } from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { dataWithFlash } from "~/lib/flash.server";
import { WEEKDAY_ORDER, WEEKDAYS } from "~/lib/labels";
import { DEFAULT_WORKING_HOURS, dayWindows } from "../../../../supabase/functions/_shared/scheduling.ts";
import { formatDateTimeDE, isISODate, isTime, minutesToTime, timeToMinutes, zonedToUtc } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Arbeitszeiten · Einstellungen" }];

type Slot = { start_time: string; end_time: string };

export async function loader({ context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const [hours, blocked, employees] = await Promise.all([
    supabase.from("working_hours").select("weekday, start_time, end_time, is_available").is("employee_id", null).order("weekday").order("start_time"),
    supabase.from("blocked_times").select("*").gte("ends_at", new Date().toISOString()).order("starts_at"),
    supabase.from("employees").select("*").order("full_name"),
  ]);
  const usingDefault = !(hours.data ?? []).length;
  const source = usingDefault ? DEFAULT_WORKING_HOURS : hours.data!;
  const byDay: Record<number, Slot[]> = {};
  for (const wd of WEEKDAY_ORDER) {
    const windows = dayWindows(wd, source.map((h) => ({ ...h, employee_id: null })));
    if (windows.length) byDay[wd] = windows.map(([s, e]) => ({ start_time: minutesToTime(s), end_time: minutesToTime(e) }));
  }
  return { byDay, usingDefault, blocked: blocked.data ?? [], employees: employees.data ?? [] };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  const intent = fd.get("intent");

  if (intent === "hours") {
    const rows: Array<{ user_id: string; weekday: number; start_time: string; end_time: string; is_available: boolean }> = [];
    for (const wd of WEEKDAY_ORDER) {
      if (fd.get(`active_${wd}`) !== "on") continue;
      const starts = fd.getAll(`start_${wd}`).map(String);
      const ends = fd.getAll(`end_${wd}`).map(String);
      const slots = starts.map((s, i) => ({ s, e: ends[i] })).filter((x) => x.s && x.e);
      for (const { s, e } of slots) {
        if (!isTime(s) || !isTime(e) || timeToMinutes(e) <= timeToMinutes(s)) {
          return dataWithFlash(request, { ok: false }, { type: "error", message: `${WEEKDAYS[wd]}: Endzeit muss nach der Startzeit liegen.` });
        }
      }
      const sorted = slots.sort((a, b) => timeToMinutes(a.s) - timeToMinutes(b.s));
      for (let i = 1; i < sorted.length; i++) {
        if (timeToMinutes(sorted[i].s) < timeToMinutes(sorted[i - 1].e)) {
          return dataWithFlash(request, { ok: false }, { type: "error", message: `${WEEKDAYS[wd]}: Zeitfenster überschneiden sich.` });
        }
      }
      for (const { s, e } of sorted) rows.push({ user_id: user.id, weekday: wd, start_time: s, end_time: e, is_available: true });
    }
    // Ersetzen der eigenen Arbeitszeiten (nur Betrieb, nicht Mitarbeiter)
    const { error: delError } = await supabase.from("working_hours").delete().is("employee_id", null);
    if (delError) return dataWithFlash(request, { ok: false }, { type: "error", message: delError.message });
    if (rows.length) {
      const { error } = await supabase.from("working_hours").insert(rows);
      if (error) return dataWithFlash(request, { ok: false }, { type: "error", message: error.message });
    } else {
      // Kein Arbeitstag: als „nicht verfügbar“ speichern, damit nicht auf Standard zurückgefallen wird
      await supabase.from("working_hours").insert({ user_id: user.id, weekday: 1, start_time: "00:00", end_time: "00:01", is_available: false });
    }
    await audit(supabase, user, "update", "working_hours", null, null, { slots: rows.length });
    return dataWithFlash(request, { ok: true }, { type: "success", message: "Arbeitszeiten gespeichert." });
  }

  if (intent === "block") {
    const title = String(fd.get("title") ?? "").trim().slice(0, 120);
    const fromDate = String(fd.get("from_date"));
    const toDate = String(fd.get("to_date") || fromDate);
    const fromTime = String(fd.get("from_time") || "00:00");
    const toTime = String(fd.get("to_time") || "23:59");
    if (!title || !isISODate(fromDate) || !isISODate(toDate) || !isTime(fromTime) || !isTime(toTime)) {
      return dataWithFlash(request, { ok: false }, { type: "error", message: "Bitte Titel und gültige Zeiten angeben." });
    }
    const start = zonedToUtc(fromDate, fromTime);
    const end = zonedToUtc(toDate, toTime);
    if (end <= start) return dataWithFlash(request, { ok: false }, { type: "error", message: "Ende muss nach dem Beginn liegen." });
    const { error } = await supabase.from("blocked_times").insert({
      user_id: user.id,
      title,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      reason: String(fd.get("reason") ?? "").trim() || null,
      employee_id: String(fd.get("employee_id") ?? "") || null,
    });
    if (error) return dataWithFlash(request, { ok: false }, { type: "error", message: error.message });
    return dataWithFlash(request, { ok: true }, { type: "success", message: "Sperrzeit eingetragen. Bestehende Termine bleiben unverändert." });
  }
  if (intent === "delete-block") {
    await supabase.from("blocked_times").delete().eq("id", String(fd.get("id")));
    return { ok: true };
  }
  if (intent === "employee") {
    const full_name = String(fd.get("full_name") ?? "").trim().slice(0, 120);
    if (!full_name) return dataWithFlash(request, { ok: false }, { type: "error", message: "Bitte einen Namen angeben." });
    await supabase.from("employees").insert({
      user_id: user.id,
      full_name,
      email: String(fd.get("email") ?? "").trim() || null,
      phone: String(fd.get("phone") ?? "").trim() || null,
    });
    return dataWithFlash(request, { ok: true }, { type: "success", message: "Mitarbeiter angelegt." });
  }
  if (intent === "toggle-employee") {
    const id = String(fd.get("id"));
    const { data: e } = await supabase.from("employees").select("is_active").eq("id", id).single();
    await supabase.from("employees").update({ is_active: !e?.is_active }).eq("id", id);
    return { ok: true };
  }
  return { ok: false };
}

function DayRow({ wd, initial }: { wd: number; initial: Slot[] }) {
  const [active, setActive] = useState(initial.length > 0);
  const [slots, setSlots] = useState<Slot[]>(initial.length ? initial : [{ start_time: "08:00", end_time: "16:30" }]);
  return (
    <div className="grid gap-3 py-3 sm:grid-cols-[10rem_1fr] sm:items-start">
      <label className="flex items-center gap-2 pt-2 text-sm font-medium text-gray-900">
        <input type="checkbox" name={`active_${wd}`} checked={active} onChange={(e) => setActive(e.target.checked)} className="size-4 rounded border-gray-300 text-blue-600" />
        {WEEKDAYS[wd]}
      </label>
      {active ? (
        <div className="space-y-2">
          {slots.map((s, i) => (
            <div key={i} className="flex items-center gap-2">
              <input type="time" name={`start_${wd}`} defaultValue={s.start_time} step={900} className={`${inputClass} w-32`} aria-label={`${WEEKDAYS[wd]} Beginn`} />
              <span className="text-gray-400">–</span>
              <input type="time" name={`end_${wd}`} defaultValue={s.end_time} step={900} className={`${inputClass} w-32`} aria-label={`${WEEKDAYS[wd]} Ende`} />
              {slots.length > 1 && (
                <button type="button" className="rounded p-1.5 text-gray-400 hover:bg-gray-100 hover:text-red-600" onClick={() => setSlots(slots.filter((_, j) => j !== i))} aria-label="Zeitfenster entfernen">
                  <Trash2 className="size-4" />
                </button>
              )}
            </div>
          ))}
          <button type="button" className="text-xs font-medium text-blue-600 hover:underline" onClick={() => setSlots([...slots, { start_time: "13:00", end_time: "16:30" }])}>
            + Zeitfenster (z. B. nach der Pause)
          </button>
        </div>
      ) : (
        <p className="pt-2 text-sm text-gray-400">Kein Arbeitstag</p>
      )}
    </div>
  );
}

export default function WorkingHours({ loaderData: d }: Route.ComponentProps) {
  const busy = useNavigation().state === "submitting";
  const block = useFetcher();
  const emp = useFetcher();
  return (
    <div className="space-y-6">
      <Form method="post">
        <input type="hidden" name="intent" value="hours" />
        <Card padded={false}>
          <CardHeader icon={Clock} title="Arbeitszeiten" description="Pausen entstehen durch getrennte Zeitfenster. Die automatische Planung nutzt nur diese Zeiten." />
          {d.usingDefault && (
            <div className="px-5 pt-4">
              <Alert type="info">Noch nicht gespeichert – es gelten die Standardzeiten Mo–Fr 08:00–12:00 und 12:30–16:30.</Alert>
            </div>
          )}
          <div className="divide-y divide-gray-100 px-5">
            {WEEKDAY_ORDER.map((wd) => (
              <Fragment key={wd}>
                <DayRow wd={wd} initial={d.byDay[wd] ?? []} />
              </Fragment>
            ))}
          </div>
          <div className="flex justify-end border-t border-gray-100 px-5 py-3">
            <Button type="submit" loading={busy}>
              Arbeitszeiten speichern
            </Button>
          </div>
        </Card>
      </Form>

      <Card padded={false}>
        <CardHeader icon={CalendarOff} title="Sperrzeiten" description="Urlaub, Fortbildung, Betriebsferien – in dieser Zeit wird nicht automatisch geplant. Feiertage werden automatisch berücksichtigt." />
        <block.Form method="post" className="grid gap-3 border-b border-gray-100 p-5 sm:grid-cols-6 sm:items-end">
          <input type="hidden" name="intent" value="block" />
          <TextField label="Titel" name="title" required placeholder="z. B. Urlaub" className="sm:col-span-2" />
          <TextField label="Von" name="from_date" type="date" required />
          <TextField label="Uhrzeit" name="from_time" type="time" defaultValue="00:00" />
          <TextField label="Bis" name="to_date" type="date" required />
          <TextField label="Uhrzeit" name="to_time" type="time" defaultValue="23:59" />
          <div className="sm:col-span-6 sm:text-right">
            <Button type="submit" size="sm" icon={<Plus className="size-4" />} loading={block.state !== "idle"}>
              Sperrzeit eintragen
            </Button>
          </div>
        </block.Form>
        {d.blocked.length === 0 ? (
          <EmptyState compact icon={CalendarOff} title="Keine anstehenden Sperrzeiten" />
        ) : (
          <ul className="divide-y divide-gray-100">
            {d.blocked.map((b) => (
              <li key={b.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                <span>
                  <span className="font-medium text-gray-900">{b.title}</span>{" "}
                  <span className="text-gray-500">
                    {formatDateTimeDE(b.starts_at)} – {formatDateTimeDE(b.ends_at)}
                  </span>
                </span>
                <ActionButton intent="delete-block" fields={{ id: b.id }} variant="ghost" icon={<Trash2 className="size-4" />}>
                  <span className="sr-only">Löschen</span>
                </ActionButton>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card padded={false}>
        <CardHeader icon={Users} title="Mitarbeiter" description="Vorbereitet für mehrere Techniker – Termine können bereits zugewiesen werden." />
        <emp.Form method="post" className="grid gap-3 border-b border-gray-100 p-5 sm:grid-cols-4 sm:items-end">
          <input type="hidden" name="intent" value="employee" />
          <TextField label="Name" name="full_name" required />
          <TextField label="E-Mail" name="email" type="email" />
          <TextField label="Telefon" name="phone" type="tel" />
          <Button type="submit" variant="secondary" icon={<Plus className="size-4" />} loading={emp.state !== "idle"}>
            Hinzufügen
          </Button>
        </emp.Form>
        {d.employees.length === 0 ? (
          <EmptyState compact icon={Users} title="Noch keine Mitarbeiter" />
        ) : (
          <ul className="divide-y divide-gray-100">
            {d.employees.map((e) => (
              <li key={e.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                <span>
                  <span className="font-medium text-gray-900">{e.full_name}</span> <span className="text-gray-500">{[e.email, e.phone].filter(Boolean).join(" · ")}</span>{" "}
                  {!e.is_active && <Badge>inaktiv</Badge>}
                </span>
                <ActionButton intent="toggle-employee" fields={{ id: e.id }} variant="ghost">
                  {e.is_active ? "Deaktivieren" : "Aktivieren"}
                </ActionButton>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
