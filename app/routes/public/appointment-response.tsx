// Öffentliche Seite für Kunden (Link aus Benachrichtigungen).
// Token = HMAC über die Termin-ID; gespeichert ist nur dessen SHA-256-Hash.
// Eine Verschiebungs- oder Absageanfrage ändert den Termin NICHT – der Handwerker entscheidet.
import { CalendarCheck, CalendarClock, CalendarX, CheckCircle2, Flame } from "lucide-react";
import { data, Form, useNavigation } from "react-router";

import type { Route } from "./+types/appointment-response";
import { Button } from "~/components/ui/button";
import { Alert } from "~/components/ui/display";
import { TextAreaField } from "~/components/ui/form";
import { coreCtx } from "~/lib/supabase.server";
import { sha256Hex } from "../../../supabase/functions/_shared/config.ts";
import { customerName, loadAppointmentBundle, notifyTechnician, templateVars } from "../../../supabase/functions/_shared/notifications.ts";
import { formatTimeDE, formatWeekdayDateDE } from "../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Ihr Wartungstermin" }, { name: "robots", content: "noindex, nofollow" }];

async function findAppointment(token: string) {
  if (!/^[A-Za-z0-9_-]{30,100}$/.test(token)) return null;
  const { admin } = coreCtx();
  const { data: a } = await admin
    .from("appointments")
    .select("id, user_id, title, starts_at, ends_at, status, customer_response, customer_response_at, customer_id")
    .eq("confirmation_token_hash", await sha256Hex(token))
    .maybeSingle();
  return a;
}

export async function loader({ params }: Route.LoaderArgs) {
  const a = await findAppointment(params.token);
  if (!a) throw data("Dieser Link ist ungültig oder abgelaufen.", { status: 404 });
  const { admin } = coreCtx();
  const [{ data: profile }, { data: customer }] = await Promise.all([
    admin.from("profiles").select("company_name, full_name, phone, email").eq("id", a.user_id).single(),
    admin.from("customers").select("first_name, last_name").eq("id", a.customer_id).single(),
  ]);
  return {
    appointment: { title: a.title, starts_at: a.starts_at, ends_at: a.ends_at, status: a.status, response: a.customer_response },
    company: { name: profile?.company_name || profile?.full_name || "Ihr Heizungsbetrieb", phone: profile?.phone ?? null, email: profile?.email ?? null },
    customerName: customer ? `${customer.first_name} ${customer.last_name}`.trim() : "",
  };
}

export async function action({ request, params }: Route.ActionArgs) {
  const a = await findAppointment(params.token);
  if (!a) throw data("Dieser Link ist ungültig oder abgelaufen.", { status: 404 });
  if (["completed", "cancelled"].includes(a.status) || Date.parse(a.starts_at) < Date.now()) {
    return { ok: false, message: "Dieser Termin kann nicht mehr geändert werden. Bitte kontaktieren Sie uns telefonisch." };
  }
  const fd = await request.formData();
  const choice = String(fd.get("response"));
  if (!["confirmed", "reschedule_requested", "cancel_requested"].includes(choice)) return { ok: false, message: "Ungültige Auswahl." };
  const note = String(fd.get("note") ?? "").trim().slice(0, 1000) || null;
  if (choice !== "confirmed" && !note && choice === "reschedule_requested") {
    return { ok: false, message: "Bitte nennen Sie uns kurz, wann es Ihnen besser passt." };
  }
  const ctx = coreCtx();
  // Nur Antwortfelder ändern – Zeitpunkt und Status bleiben unverändert (Ausnahme: Bestätigung).
  await ctx.admin
    .from("appointments")
    .update({
      customer_response: choice,
      customer_response_note: note,
      customer_response_at: new Date().toISOString(),
      ...(choice === "confirmed" && a.status === "planned" ? { status: "confirmed" } : {}),
    })
    .eq("id", a.id);
  await ctx.admin.from("audit_logs").insert({
    user_id: a.user_id,
    action: "customer_response",
    entity_type: "appointment",
    entity_id: a.id,
    new_values: { response: choice, note },
  });

  const b = await loadAppointmentBundle(ctx.admin, a.id);
  const label = choice === "confirmed" ? "bestätigt" : choice === "reschedule_requested" ? "möchte verschieben" : "möchte absagen";
  await notifyTechnician(ctx, {
    userId: a.user_id,
    key: "technician.customer_response",
    dedupeKey: `customer-response:${a.id}:${choice}:${note ?? ""}`.slice(0, 300),
    vars: await templateVars(ctx.env, b, { details: `${customerName(b.customer)} ${label}${note ? `: „${note}“` : "."}` }),
    customerId: a.customer_id,
    appointmentId: a.id,
    profile: b.profile,
    prefs: b.prefs,
  });
  return {
    ok: true,
    message:
      choice === "confirmed"
        ? "Vielen Dank! Ihr Termin ist bestätigt."
        : choice === "reschedule_requested"
          ? "Vielen Dank! Wir melden uns mit einem neuen Terminvorschlag. Bis dahin bleibt der bisherige Termin bestehen."
          : "Vielen Dank für Ihre Nachricht. Wir melden uns zur Bestätigung der Absage.",
  };
}

export default function AppointmentResponse({ loaderData: d, actionData }: Route.ComponentProps) {
  const nav = useNavigation();
  const busy = (v: string) => nav.state === "submitting" && nav.formData?.get("response") === v;
  const a = d.appointment;
  const closed = ["completed", "cancelled"].includes(a.status) || Date.parse(a.starts_at) < Date.now();
  return (
    <div className="flex min-h-screen items-start justify-center bg-gray-50 px-4 py-10 sm:items-center">
      <div className="w-full max-w-lg">
        <div className="mb-6 flex items-center gap-2 text-gray-900">
          <span className="flex size-9 items-center justify-center rounded-lg bg-blue-600 text-white">
            <Flame className="size-5" />
          </span>
          <span className="text-lg font-semibold">{d.company.name}</span>
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <p className="text-sm text-gray-500">{d.customerName ? `Guten Tag ${d.customerName},` : "Guten Tag,"} Ihr Termin:</p>
          <h1 className="mt-1 text-xl font-semibold text-gray-900">{a.title}</h1>
          <p className="mt-3 flex items-center gap-2 text-gray-800">
            <CalendarClock className="size-5 text-blue-600" />
            {formatWeekdayDateDE(a.starts_at)}, {formatTimeDE(a.starts_at)}–{formatTimeDE(a.ends_at)} Uhr
          </p>
          {a.status === "cancelled" && <Alert type="warning" className="mt-4">Dieser Termin wurde abgesagt.</Alert>}
          {a.status === "completed" && <Alert type="success" className="mt-4">Diese Wartung wurde bereits durchgeführt.</Alert>}

          {actionData ? (
            <Alert type={actionData.ok ? "success" : "error"} className="mt-6">
              {actionData.message}
            </Alert>
          ) : a.response === "confirmed" ? (
            <p className="mt-6 flex items-center gap-2 text-sm text-green-700">
              <CheckCircle2 className="size-5" /> Sie haben diesen Termin bereits bestätigt.
            </p>
          ) : null}

          {!closed && !actionData?.ok && (
            <Form method="post" className="mt-6 space-y-4">
              <Button type="submit" name="response" value="confirmed" variant="success" className="w-full" icon={<CalendarCheck className="size-4" />} loading={busy("confirmed")}>
                Termin bestätigen
              </Button>
              <div className="rounded-xl border border-gray-200 p-4">
                <TextAreaField label="Passt der Termin nicht?" name="note" rows={3} placeholder="z. B. „Ab dem 20. vormittags möglich“" />
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <Button type="submit" name="response" value="reschedule_requested" variant="secondary" icon={<CalendarClock className="size-4" />} loading={busy("reschedule_requested")}>
                    Verschiebung anfragen
                  </Button>
                  <Button type="submit" name="response" value="cancel_requested" variant="ghost" icon={<CalendarX className="size-4" />} loading={busy("cancel_requested")}>
                    Termin absagen
                  </Button>
                </div>
                <p className="mt-2 text-xs text-gray-500">Ihr Termin bleibt bestehen, bis wir Ihre Anfrage bestätigt haben.</p>
              </div>
            </Form>
          )}
        </div>
        {(d.company.phone || d.company.email) && (
          <p className="mt-4 text-center text-sm text-gray-500">
            Fragen? {d.company.phone && <a href={`tel:${d.company.phone}`} className="text-blue-600">{d.company.phone}</a>}
            {d.company.phone && d.company.email && " · "}
            {d.company.email && <a href={`mailto:${d.company.email}`} className="text-blue-600">{d.company.email}</a>}
          </p>
        )}
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="max-w-md rounded-2xl border border-gray-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold">Link ungültig</h1>
        <p className="mt-2 text-sm text-gray-600">Dieser Link ist ungültig oder abgelaufen. Bitte wenden Sie sich direkt an Ihren Heizungsbetrieb.</p>
      </div>
    </div>
  );
}
