import { Camera, Eraser, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { data, Form, redirect, useNavigation } from "react-router";

import type { Route } from "./+types/complete";
import { customerLabel, systemShort } from "~/components/app/appointments";
import { Button, ButtonLink } from "~/components/ui/button";
import { Alert, Card, PageHeader } from "~/components/ui/display";
import { Checkbox, FormError, FormSection, inputClass, SelectField, TextAreaField, TextField } from "~/components/ui/form";
import { ctx } from "~/lib/auth.server";
import { redirectWithFlash } from "~/lib/flash.server";
import { DEFAULT_CHECKLIST, INTERVAL_OPTIONS } from "~/lib/labels";
import { completeAppointment } from "~/lib/reports.server";
import { addMonths, formatWeekdayDateDE, isISODate, isTime, todayInTz, zonedParts } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Wartung abschließen · Wartungsmanager" }];

export async function loader({ params, context }: Route.LoaderArgs) {
  const { supabase, user } = ctx(context);
  const { data: a } = await supabase
    .from("appointments")
    .select("id, title, status, starts_at, customers(first_name, last_name, company_name), heating_systems(system_name, heating_type, manufacturer, model), maintenance_plans(interval_months), employees(full_name)")
    .eq("id", params.id)
    .maybeSingle();
  if (!a) throw data("Termin nicht gefunden.", { status: 404 });
  if (a.status === "completed") {
    const { data: r } = await supabase.from("maintenance_reports").select("id").eq("appointment_id", a.id).maybeSingle();
    throw redirect(r ? `/protokolle/${r.id}` : `/termine/${a.id}`);
  }
  if (a.status === "cancelled") throw redirect(`/termine/${a.id}`);
  const [{ data: profile }, { data: prefs }] = await Promise.all([
    supabase.from("profiles").select("full_name, default_interval_months").eq("id", user.id).single(),
    supabase.from("notification_preferences").select("send_report_to_customer").eq("user_id", user.id).maybeSingle(),
  ]);
  const plan = a.maintenance_plans as unknown as { interval_months: number } | null;
  const interval = plan?.interval_months ?? profile?.default_interval_months ?? 12;
  const today = todayInTz();
  const startDate = zonedParts(new Date(a.starts_at)).date;
  const performedDate = startDate <= today ? startDate : today;
  return {
    a,
    technician: (a.employees as unknown as { full_name: string } | null)?.full_name ?? profile?.full_name ?? "",
    interval,
    performedDate,
    performedTime: startDate <= today ? zonedParts(new Date(a.starts_at)).time : zonedParts(new Date()).time.slice(0, 5),
    today,
    sendReport: prefs?.send_report_to_customer ?? true,
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  const errors: Record<string, string> = {};
  const performed_date = String(fd.get("performed_date") ?? "");
  const performed_time = String(fd.get("performed_time") ?? "");
  if (!isISODate(performed_date)) errors.performed_date = "Bitte Datum angeben.";
  if (!isTime(performed_time)) errors.performed_time = "Bitte Uhrzeit angeben.";
  const followup = fd.get("followup") === "no" ? "no" : fd.get("followup") === "yes" ? "yes" : null;
  if (!followup) errors.followup = "Bitte angeben, ob eine weitere Wartung geplant werden soll.";
  const followup_date = String(fd.get("followup_date") ?? "") || null;
  const followup_time = String(fd.get("followup_time") ?? "") || null;
  if (followup === "yes" && followup_date && (!isISODate(followup_date) || followup_date <= todayInTz())) errors.followup_date = "Datum muss in der Zukunft liegen.";
  if (followup_time && !isTime(followup_time)) errors.followup_time = "Ungültige Uhrzeit.";
  const interval = Number(fd.get("interval_months"));
  if (!(interval >= 1 && interval <= 120)) errors.interval_months = "Ungültiges Intervall.";
  if (Object.keys(errors).length) return data({ errors: { ...errors, _form: "Bitte prüfen Sie die markierten Felder." } }, { status: 400 });

  const text = (k: string, max = 5000) => String(fd.get(k) ?? "").trim().slice(0, max) || null;
  const titles = fd.getAll("check_title").map(String);
  const done = new Set(fd.getAll("check_done").map(String));
  const checklist = titles
    .map((t, i) => ({ title: t.trim().slice(0, 200), is_completed: done.has(String(i)), description: null }))
    .filter((c) => c.title);
  const names = fd.getAll("material_name").map(String);
  const qty = fd.getAll("material_qty").map(String);
  const materials = names.map((n, i) => ({ name: n.trim().slice(0, 200), quantity: (qty[i] ?? "").trim().slice(0, 50) })).filter((m) => m.name);

  const result = await completeAppointment(supabase, user, params.id, {
    performed_date,
    performed_time,
    technician_name: text("technician_name", 120),
    work_description: text("work_description"),
    detected_defects: text("detected_defects"),
    notes: text("notes"),
    materials,
    checklist,
    signature: String(fd.get("signature") ?? "") || null,
    photos: fd.getAll("photos").filter((f): f is File => f instanceof File),
    followup: followup!,
    followup_date: followup === "yes" ? followup_date : null,
    followup_time: followup === "yes" ? followup_time : null,
    interval_months: interval,
    send_report: fd.get("send_report") === "on",
  });
  if (!result.ok) return data({ errors: { _form: result.error } as Record<string, string> }, { status: 400 });
  return redirectWithFlash(request, `/protokolle/${result.reportId}`, {
    type: "success",
    message: ["Wartung abgeschlossen.", ...result.notices].join(" "),
  });
}

function SignaturePad() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [value, setValue] = useState("");
  const drawing = useRef(false);

  useEffect(() => {
    const c = canvas.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const g = c.getContext("2d")!;
    g.scale(ratio, ratio);
    g.lineWidth = 2;
    g.lineCap = "round";
    g.strokeStyle = "#111827";
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  return (
    <div className="sm:col-span-2">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-sm font-medium text-gray-700">Unterschrift Kunde</span>
        <Button
          size="sm"
          variant="ghost"
          icon={<Eraser className="size-4" />}
          onClick={() => {
            const c = canvas.current!;
            c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
            setValue("");
          }}
        >
          Löschen
        </Button>
      </div>
      <canvas
        ref={canvas}
        className="h-40 w-full touch-none rounded-lg border border-gray-300 bg-white"
        onPointerDown={(e) => {
          drawing.current = true;
          canvas.current!.setPointerCapture(e.pointerId);
          const g = canvas.current!.getContext("2d")!;
          const [x, y] = pos(e);
          g.beginPath();
          g.moveTo(x, y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const g = canvas.current!.getContext("2d")!;
          const [x, y] = pos(e);
          g.lineTo(x, y);
          g.stroke();
        }}
        onPointerUp={() => {
          drawing.current = false;
          setValue(canvas.current!.toDataURL("image/png"));
        }}
        aria-label="Unterschriftsfeld"
      />
      <input type="hidden" name="signature" value={value} />
      <p className="mt-1 text-xs text-gray-500">{value ? "Unterschrift erfasst." : "Mit Finger oder Maus unterschreiben (optional)."}</p>
    </div>
  );
}

export default function CompleteAppointment({ loaderData: d, actionData }: Route.ComponentProps) {
  const e = (actionData?.errors ?? {}) as Record<string, string>;
  const busy = useNavigation().state === "submitting";
  const [items, setItems] = useState<Array<{ key: string; title: string }>>(() => DEFAULT_CHECKLIST.map((title) => ({ key: crypto.randomUUID?.() ?? title, title })));
  const [materials, setMaterials] = useState([{ key: "m0" }]);
  const [followup, setFollowup] = useState<"yes" | "no" | "">("");
  const [interval, setIntervalMonths] = useState(String(d.interval));
  const [photoCount, setPhotoCount] = useState(0);
  const suggested = addMonths(d.performedDate, Number(interval) || 12);

  return (
    <>
      <PageHeader
        back={{ to: `/termine/${d.a.id}`, label: "Termin" }}
        title="Wartung abschließen"
        description={`${customerLabel(d.a.customers as never)} · ${systemShort(d.a.heating_systems as never)} · ${formatWeekdayDateDE(d.a.starts_at)}`}
      />
      <Form method="post" encType="multipart/form-data" noValidate>
        <Card>
          <FormError errors={e} />
          <div className="mt-2">
            <FormSection title="Durchführung">
              <TextField label="Durchgeführt am" name="performed_date" type="date" required max={d.today} defaultValue={d.performedDate} error={e.performed_date} />
              <TextField label="Uhrzeit" name="performed_time" type="time" required defaultValue={d.performedTime} error={e.performed_time} />
              <TextField label="Techniker" name="technician_name" defaultValue={d.technician} className="sm:col-span-2" />
              <TextAreaField label="Durchgeführte Arbeiten" name="work_description" rows={4} className="sm:col-span-2" />
              <TextAreaField label="Festgestellte Mängel" name="detected_defects" hint="Leer lassen, wenn keine Mängel festgestellt wurden." className="sm:col-span-2" />
              <TextAreaField label="Bemerkungen" name="notes" className="sm:col-span-2" />
            </FormSection>

            <FormSection title="Checkliste" description="Erledigte Punkte abhaken. Eigene Punkte können ergänzt werden.">
              <ul className="space-y-2 sm:col-span-2">
                {items.map((it, i) => (
                  <li key={it.key} className="flex items-center gap-3">
                    <input type="checkbox" name="check_done" value={String(i)} className="size-5 rounded border-gray-300 text-blue-600" aria-label={`${it.title} erledigt`} />
                    <input
                      name="check_title"
                      defaultValue={it.title}
                      className={inputClass}
                      aria-label="Prüfpunkt"
                    />
                    <button type="button" className="rounded p-1.5 text-gray-400 hover:bg-gray-100 hover:text-red-600" onClick={() => setItems(items.filter((x) => x.key !== it.key))} aria-label="Punkt entfernen">
                      <Trash2 className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
              <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setItems([...items, { key: `n${Date.now()}`, title: "" }])}>
                Punkt hinzufügen
              </Button>
            </FormSection>

            <FormSection title="Verwendete Materialien">
              <ul className="space-y-2 sm:col-span-2">
                {materials.map((m) => (
                  <li key={m.key} className="flex gap-2">
                    <input name="material_name" placeholder="Material, z.B. Brennerdüse" className={inputClass} aria-label="Material" />
                    <input name="material_qty" placeholder="Menge" className={`${inputClass} w-28`} aria-label="Menge" />
                    <button type="button" className="rounded p-1.5 text-gray-400 hover:bg-gray-100 hover:text-red-600" onClick={() => setMaterials(materials.filter((x) => x.key !== m.key))} aria-label="Material entfernen">
                      <Trash2 className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
              <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setMaterials([...materials, { key: `m${Date.now()}` }])}>
                Material hinzufügen
              </Button>
            </FormSection>

            <FormSection title="Fotos & Unterschrift">
              <div className="sm:col-span-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50">
                  <Camera className="size-4" /> Fotos aufnehmen / auswählen
                  <input type="file" name="photos" accept="image/*" capture="environment" multiple className="sr-only" onChange={(ev) => setPhotoCount(ev.target.files?.length ?? 0)} />
                </label>
                <span className="ml-3 text-sm text-gray-500">{photoCount ? `${photoCount} Foto(s) ausgewählt` : "max. 15 MB pro Bild"}</span>
              </div>
              <SignaturePad />
            </FormSection>

            <FormSection title="Soll eine weitere Wartung geplant werden?" description="Der Wartungsplan wird entsprechend fortgeschrieben.">
              <div className="flex gap-3 sm:col-span-2" role="radiogroup">
                {(["yes", "no"] as const).map((v) => (
                  <label key={v} className={`flex flex-1 cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm font-medium ${followup === v ? "border-blue-500 bg-blue-50 text-blue-800" : "border-gray-300 text-gray-700"}`}>
                    <input type="radio" name="followup" value={v} checked={followup === v} onChange={() => setFollowup(v)} className="text-blue-600" />
                    {v === "yes" ? "Ja, weitere Wartung planen" : "Nein, keine weitere Wartung"}
                  </label>
                ))}
              </div>
              {e.followup && <p className="text-sm text-red-600 sm:col-span-2">{e.followup}</p>}
              <SelectField
                label="Wartungsintervall"
                name="interval_months"
                value={interval}
                onChange={(ev) => setIntervalMonths(ev.target.value)}
                options={[...INTERVAL_OPTIONS, { value: 18, label: "Alle 18 Monate" }, { value: 36, label: "Alle 3 Jahre" }].map((o) => ({ value: String(o.value), label: o.label }))}
                error={e.interval_months}
              />
              {followup === "yes" && (
                <>
                  <TextField label="Nächste Wartung am" name="followup_date" type="date" defaultValue={suggested} key={suggested} min={d.today} error={e.followup_date} hint="Vorschlag aus dem Intervall – frei änderbar." />
                  <TextField label="Uhrzeit (optional)" name="followup_time" type="time" step={900} error={e.followup_time} hint="Mit Uhrzeit wird sofort ein Termin angelegt, sonst plant die Automatik." />
                </>
              )}
            </FormSection>

            <FormSection title="Bericht">
              <Checkbox name="send_report" label="PDF-Bericht per E-Mail an den Kunden senden" description="Nur bei erteilter E-Mail-Einwilligung." defaultChecked={d.sendReport} className="sm:col-span-2" />
            </FormSection>
          </div>
        </Card>
        {busy && (
          <Alert type="info" className="mt-4">
            Protokoll und PDF werden erstellt …
          </Alert>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <ButtonLink to={`/termine/${d.a.id}`} variant="ghost">
            Abbrechen
          </ButtonLink>
          <Button type="submit" variant="success" loading={busy}>
            Wartung abschließen
          </Button>
        </div>
      </Form>
    </>
  );
}
