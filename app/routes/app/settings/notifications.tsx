import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { Form, Link, useNavigation } from "react-router";

import type { Route } from "./+types/notifications";
import { Button } from "~/components/ui/button";
import { Alert, Badge, Card, CardHeader } from "~/components/ui/display";
import { Checkbox, FormSection, TextAreaField, TextField } from "~/components/ui/form";
import { audit } from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { getCoreEnv } from "~/lib/env.server";
import { dataWithFlash } from "~/lib/flash.server";
import { channelConfigured } from "../../../../supabase/functions/_shared/config.ts";
import { DEFAULT_TEMPLATES, PLACEHOLDERS, type TemplateKey } from "../../../../supabase/functions/_shared/templates.ts";

export const meta = () => [{ title: "Benachrichtigungen · Einstellungen" }];

const BOOLS = [
  "technician_email_enabled",
  "technician_sms_enabled",
  "technician_whatsapp_enabled",
  "customer_email_enabled",
  "customer_sms_enabled",
  "customer_whatsapp_enabled",
  "notify_on_appointment_created",
  "notify_before_appointment",
  "notify_on_appointment_changed",
  "notify_after_maintenance",
  "notify_on_followup_created",
  "send_report_to_customer",
] as const;

export async function loader({ context }: Route.LoaderArgs) {
  const { supabase, user } = ctx(context);
  const { data: prefs } = await supabase.from("notification_preferences").select("*").eq("user_id", user.id).maybeSingle();
  const env = getCoreEnv();
  return {
    prefs: prefs ?? {},
    configured: { email: channelConfigured(env, "email"), sms: channelConfigured(env, "sms"), whatsapp: channelConfigured(env, "whatsapp") },
    templates: Object.entries(DEFAULT_TEMPLATES).map(([key, t]) => ({ key: key as TemplateKey, ...t })),
    placeholders: PLACEHOLDERS,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  const update: Record<string, unknown> = { user_id: user.id };
  for (const k of BOOLS) update[k] = fd.get(k) === "on";
  const templates: Record<string, { subject?: string; body?: string }> = {};
  for (const key of Object.keys(DEFAULT_TEMPLATES) as TemplateKey[]) {
    const subject = String(fd.get(`tpl_subject:${key}`) ?? "").trim().slice(0, 200);
    const body = String(fd.get(`tpl_body:${key}`) ?? "").replace(/\r\n/g, "\n").trim().slice(0, 4000);
    const def = DEFAULT_TEMPLATES[key];
    const entry: { subject?: string; body?: string } = {};
    if (subject && subject !== def.subject) entry.subject = subject;
    if (body && body !== def.body.trim()) entry.body = body;
    if (entry.subject || entry.body) templates[key] = entry;
  }
  update.templates = templates;
  const { error } = await supabase.from("notification_preferences").upsert(update, { onConflict: "user_id" });
  if (error) return dataWithFlash(request, { ok: false }, { type: "error", message: error.message });
  await audit(supabase, user, "update", "notification_preferences", user.id);
  return dataWithFlash(request, { ok: true }, { type: "success", message: "Benachrichtigungseinstellungen gespeichert." });
}

function ChannelRow({ name, label, prefs, configured }: { name: string; label: string; prefs: Record<string, unknown>; configured: boolean }) {
  return (
    <Checkbox
      name={name}
      label={
        <span className="flex items-center gap-2">
          {label} {!configured && <Badge tone="amber">nicht eingerichtet</Badge>}
        </span>
      }
      defaultChecked={prefs[name] === true}
    />
  );
}

export default function NotificationSettings({ loaderData: d }: Route.ComponentProps) {
  const busy = useNavigation().state === "submitting";
  const p = d.prefs as Record<string, unknown>;
  const overrides = (p.templates ?? {}) as Record<string, { subject?: string; body?: string }>;
  const [open, setOpen] = useState<string | null>(null);
  const missing = Object.entries(d.configured).filter(([, ok]) => !ok);
  return (
    <Form method="post" className="space-y-6">
      {missing.length > 0 && (
        <Alert type="info" action={<Link to="/einstellungen/integrationen" className="text-sm font-medium text-blue-700 hover:underline">Einrichten</Link>}>
          Nicht eingerichtete Kanäle werden übersprungen. Es wird nie ein Versand vorgetäuscht – fehlgeschlagene Nachrichten erscheinen unter „Benachrichtigungen“.
        </Alert>
      )}
      <Card>
        <FormSection title="Kanäle an Kunden" description="Versand nur, wenn der Kunde für den Kanal eingewilligt hat. Sonst entsteht eine manuelle Aufgabe.">
          <div className="space-y-3 sm:col-span-2">
            <ChannelRow name="customer_email_enabled" label="E-Mail" prefs={p} configured={d.configured.email} />
            <ChannelRow name="customer_sms_enabled" label="SMS" prefs={p} configured={d.configured.sms} />
            <ChannelRow name="customer_whatsapp_enabled" label="WhatsApp" prefs={p} configured={d.configured.whatsapp} />
          </div>
        </FormSection>
        <FormSection title="Kanäle an Sie" description="An die E-Mail-Adresse bzw. Telefonnummer aus Ihrem Profil.">
          <div className="space-y-3 sm:col-span-2">
            <ChannelRow name="technician_email_enabled" label="E-Mail" prefs={p} configured={d.configured.email} />
            <ChannelRow name="technician_sms_enabled" label="SMS" prefs={p} configured={d.configured.sms} />
            <ChannelRow name="technician_whatsapp_enabled" label="WhatsApp" prefs={p} configured={d.configured.whatsapp} />
          </div>
        </FormSection>
        <FormSection title="Anlässe">
          <div className="space-y-3 sm:col-span-2">
            <Checkbox name="notify_on_appointment_created" label="Neuer Wartungstermin" defaultChecked={p.notify_on_appointment_created !== false} />
            <Checkbox name="notify_on_appointment_changed" label="Termin geändert oder abgesagt" defaultChecked={p.notify_on_appointment_changed !== false} />
            <Checkbox name="notify_before_appointment" label="Erinnerung vor dem Termin" description="Zeitpunkt unter „Wartung & Automatik“." defaultChecked={p.notify_before_appointment !== false} />
            <Checkbox name="notify_after_maintenance" label="Nach abgeschlossener Wartung" defaultChecked={p.notify_after_maintenance !== false} />
            <Checkbox name="notify_on_followup_created" label="Folgewartung angelegt" defaultChecked={p.notify_on_followup_created !== false} />
            <Checkbox name="send_report_to_customer" label="PDF-Bericht standardmäßig an Kunden senden" defaultChecked={p.send_report_to_customer !== false} />
          </div>
        </FormSection>
      </Card>

      <Card padded={false}>
        <CardHeader title="Nachrichtenvorlagen" description={`Platzhalter: ${Object.keys(d.placeholders).join(" ")}`} />
        <ul className="divide-y divide-gray-100">
          {d.templates.map((t) => {
            const o = overrides[t.key] ?? {};
            const custom = !!(o.subject || o.body);
            return (
              <li key={t.key} className="px-5 py-3">
                <button type="button" className="flex w-full items-center justify-between text-left text-sm font-medium text-gray-900" onClick={() => setOpen(open === t.key ? null : t.key)}>
                  <span>
                    {t.label} {custom && <Badge tone="blue">angepasst</Badge>}
                  </span>
                  <span className="text-xs text-gray-500">{open === t.key ? "Schließen" : "Bearbeiten"}</span>
                </button>
                <div className={open === t.key ? "mt-3 space-y-3" : "hidden"}>
                  <TextField label="Betreff" name={`tpl_subject:${t.key}`} defaultValue={o.subject ?? t.subject} />
                  <TextAreaField label="Text" name={`tpl_body:${t.key}`} rows={8} defaultValue={o.body ?? t.body} className="font-mono" />
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-800"
                    onClick={(e) => {
                      const li = e.currentTarget.closest("li")!;
                      (li.querySelector(`[name="tpl_subject:${t.key}"]`) as HTMLInputElement).value = t.subject;
                      (li.querySelector(`[name="tpl_body:${t.key}"]`) as HTMLTextAreaElement).value = t.body;
                    }}
                  >
                    <RotateCcw className="size-3" /> Standardtext wiederherstellen
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
      <div className="flex justify-end">
        <Button type="submit" loading={busy}>
          Speichern
        </Button>
      </div>
    </Form>
  );
}
