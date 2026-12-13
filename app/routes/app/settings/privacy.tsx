import { Download, ShieldCheck, Trash2 } from "lucide-react";
import { Link, redirect } from "react-router";

import type { Route } from "./+types/privacy";
import { Badge, Card, CardHeader } from "~/components/ui/display";
import { TextField } from "~/components/ui/form";
import { ConfirmAction } from "~/components/ui/interactive";
import { ctx } from "~/lib/auth.server";
import { dataWithFlash } from "~/lib/flash.server";
import { getAdminClient } from "~/lib/supabase.server";
import { formatDateDE } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Datenschutz · Einstellungen" }];

export async function loader({ context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const { data: customers } = await supabase
    .from("customers")
    .select("id, first_name, last_name, email_consent, email_consent_at, sms_consent, sms_consent_at, whatsapp_consent, whatsapp_consent_at")
    .order("last_name");
  const list = customers ?? [];
  return {
    customers: list,
    counts: {
      email: list.filter((c) => c.email_consent).length,
      sms: list.filter((c) => c.sms_consent).length,
      whatsapp: list.filter((c) => c.whatsapp_consent).length,
    },
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  if (fd.get("intent") !== "delete-account") return { ok: false };
  if (String(fd.get("confirm") ?? "").trim().toUpperCase() !== "LÖSCHEN") {
    return dataWithFlash(request, { ok: false }, { type: "error", message: "Bitte zur Bestätigung LÖSCHEN eingeben." });
  }
  // Alle Dateien des Betriebs im Storage entfernen
  const admin = getAdminClient();
  for (const area of ["customers", "systems", "appointments", "reports", "photos", "signatures", "branding"]) {
    const { data: files } = await admin.storage.from("maintenance-files").list(`${user.id}/${area}`, { limit: 1000 });
    if (files?.length) await admin.storage.from("maintenance-files").remove(files.map((f) => `${user.id}/${area}/${f.name}`));
  }
  // Konto löschen – alle Daten hängen per CASCADE am Profil/Benutzer
  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) return dataWithFlash(request, { ok: false }, { type: "error", message: `Löschen fehlgeschlagen: ${error.message}` });
  await supabase.auth.signOut();
  return redirect("/login?geloescht=1");
}

export default function Privacy({ loaderData: d }: Route.ComponentProps) {
  const consent = (given: boolean, at: string | null) => (given ? <Badge tone="green">{at ? formatDateDE(new Date(at)) : "ja"}</Badge> : <span className="text-gray-300">–</span>);
  return (
    <div className="space-y-6">
      <Card padded={false}>
        <CardHeader icon={Download} title="Datenexport" description="Alle gespeicherten Daten als JSON (Art. 15 / 20 DSGVO). Für einen einzelnen Kunden: Export-Link in der Tabelle." />
        <div className="p-5">
          <a href="/export" className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
            <Download className="size-4" /> Alle Daten exportieren
          </a>
        </div>
      </Card>

      <Card padded={false}>
        <CardHeader
          icon={ShieldCheck}
          title="Einwilligungen der Kunden"
          description={`E-Mail: ${d.counts.email} · SMS: ${d.counts.sms} · WhatsApp: ${d.counts.whatsapp} von ${d.customers.length} Kunden`}
        />
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs font-medium text-gray-500">
              <tr>
                <th className="px-5 py-2">Kunde</th>
                <th className="px-3 py-2">E-Mail</th>
                <th className="px-3 py-2">SMS</th>
                <th className="px-3 py-2">WhatsApp</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {d.customers.map((c) => (
                <tr key={c.id}>
                  <td className="px-5 py-2">
                    <Link to={`/kunden/${c.id}`} className="hover:text-blue-700">
                      {c.last_name}, {c.first_name}
                    </Link>
                  </td>
                  <td className="px-3 py-2">{consent(c.email_consent, c.email_consent_at)}</td>
                  <td className="px-3 py-2">{consent(c.sms_consent, c.sms_consent_at)}</td>
                  <td className="px-3 py-2">{consent(c.whatsapp_consent, c.whatsapp_consent_at)}</td>
                  <td className="px-3 py-2 text-right">
                    <a href={`/export?kunde=${c.id}`} className="text-xs text-blue-600 hover:underline">
                      Export
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-gray-100 px-5 py-3 text-xs text-gray-500">
          Einwilligungen werden in der Kundenakte erteilt oder widerrufen; jede Änderung wird mit Zeitstempel im Änderungsprotokoll festgehalten. Kunden löschen Sie vollständig über „Löschen“ in der Kundenakte.
        </p>
      </Card>

      <Card padded={false} className="border-red-200">
        <CardHeader icon={Trash2} title="Konto löschen" description="Löscht Ihr Konto mit allen Kunden, Anlagen, Terminen, Protokollen und Dateien endgültig." />
        <div className="p-5">
          <ConfirmAction intent="delete-account" label="Konto endgültig löschen" icon={<Trash2 className="size-4" />} title="Konto wirklich löschen?" description="Alle Daten werden unwiderruflich gelöscht. Exportieren Sie Ihre Daten vorher." confirmLabel="Endgültig löschen">
            <TextField label="Zur Bestätigung LÖSCHEN eingeben" name="confirm" autoComplete="off" />
          </ConfirmAction>
        </div>
      </Card>
    </div>
  );
}
