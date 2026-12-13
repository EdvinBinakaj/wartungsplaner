import { ImageIcon, KeyRound } from "lucide-react";
import { data, Form, useFetcher, useNavigation } from "react-router";

import type { Route } from "./+types/profile";
import { Button } from "~/components/ui/button";
import { Alert, Card, CardHeader } from "~/components/ui/display";
import { FormError, FormSection, TextField } from "~/components/ui/form";
import { audit } from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { BUCKET } from "~/lib/files.server";
import { dataWithFlash } from "~/lib/flash.server";
import { parseForm, profileSchema } from "~/lib/validation";

export const meta = () => [{ title: "Profil · Einstellungen" }];

export async function loader({ context }: Route.LoaderArgs) {
  const { supabase, user } = ctx(context);
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  let logoUrl: string | null = null;
  if (profile?.logo_path) {
    const s = await supabase.storage.from(BUCKET).createSignedUrl(profile.logo_path, 3600);
    logoUrl = s.data?.signedUrl ?? null;
  }
  return { profile, logoUrl, email: user.email };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  const intent = fd.get("intent");

  if (intent === "logo") {
    const file = fd.get("logo");
    if (!(file instanceof File) || !file.size) return { ok: false, message: "Bitte eine Bilddatei auswählen." };
    if (!["image/png", "image/jpeg"].includes(file.type)) return { ok: false, message: "Nur PNG oder JPG (für den PDF-Bericht)." };
    if (file.size > 2 * 1024 * 1024) return { ok: false, message: "Logo darf max. 2 MB groß sein." };
    const path = `${user.id}/branding/logo-${Date.now()}.${file.type === "image/png" ? "png" : "jpg"}`;
    const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type });
    if (up.error) return { ok: false, message: up.error.message };
    const { data: old } = await supabase.from("profiles").select("logo_path").eq("id", user.id).single();
    await supabase.from("profiles").update({ logo_path: path }).eq("id", user.id);
    if (old?.logo_path) await supabase.storage.from(BUCKET).remove([old.logo_path]);
    return { ok: true, message: "Logo gespeichert." };
  }
  if (intent === "remove-logo") {
    const { data: old } = await supabase.from("profiles").select("logo_path").eq("id", user.id).single();
    if (old?.logo_path) await supabase.storage.from(BUCKET).remove([old.logo_path]);
    await supabase.from("profiles").update({ logo_path: null }).eq("id", user.id);
    return { ok: true, message: "Logo entfernt." };
  }
  if (intent === "password") {
    const pw = String(fd.get("password") ?? "");
    if (pw.length < 8) return { ok: false, message: "Das Passwort muss mindestens 8 Zeichen haben." };
    if (pw !== String(fd.get("password_confirm") ?? "")) return { ok: false, message: "Die Passwörter stimmen nicht überein." };
    const { error } = await supabase.auth.updateUser({ password: pw });
    return error ? { ok: false, message: `Passwort konnte nicht geändert werden: ${error.message}` } : { ok: true, message: "Passwort geändert." };
  }

  const parsed = parseForm(profileSchema, fd);
  if (!parsed.ok) return data({ errors: parsed.errors, values: parsed.values }, { status: 400 });
  const { error } = await supabase.from("profiles").update(parsed.data).eq("id", user.id);
  if (error) return data({ errors: { _form: error.message }, values: parsed.values }, { status: 400 });
  await audit(supabase, user, "update", "profile", user.id);
  return dataWithFlash(request, { saved: true }, { type: "success", message: "Profil gespeichert." });
}

export default function ProfileSettings({ loaderData: d, actionData }: Route.ComponentProps) {
  const p = d.profile ?? {};
  const busy = useNavigation().state === "submitting";
  const logo = useFetcher<{ ok: boolean; message: string }>();
  const pw = useFetcher<{ ok: boolean; message: string }>();
  const a = (actionData ?? {}) as { errors?: Record<string, string>; values?: Record<string, string> };
  const v = (k: string) => a.values?.[k] ?? p[k] ?? "";
  return (
    <div className="space-y-6">
      <Form method="post" noValidate>
        <Card>
          <FormError errors={a.errors} />
          <FormSection title="Betrieb" description="Erscheint in Nachrichten an Kunden und im PDF-Bericht.">
            <TextField label="Firmenname" name="company_name" defaultValue={v("company_name")} error={a.errors?.company_name} />
            <TextField label="Ihr Name" name="full_name" defaultValue={v("full_name")} error={a.errors?.full_name} />
            <TextField label="Telefon" name="phone" type="tel" defaultValue={v("phone")} error={a.errors?.phone} hint="Auch für SMS/WhatsApp-Benachrichtigungen an Sie." />
            <TextField label="E-Mail" name="email_display" defaultValue={d.email ?? ""} disabled hint="Login-E-Mail; Benachrichtigungen gehen hierhin." />
            <TextField label="Adresse" name="address" defaultValue={v("address")} error={a.errors?.address} className="sm:col-span-2" />
            <TextField label="PLZ" name="postal_code" defaultValue={v("postal_code")} error={a.errors?.postal_code} />
            <TextField label="Ort" name="city" defaultValue={v("city")} error={a.errors?.city} />
            <TextField label="Land" name="country" defaultValue={v("country") || "Deutschland"} error={a.errors?.country} />
          </FormSection>
          <div className="mt-4 flex justify-end">
            <Button type="submit" loading={busy}>
              Speichern
            </Button>
          </div>
        </Card>
      </Form>

      <Card padded={false}>
        <CardHeader icon={ImageIcon} title="Firmenlogo" description="Wird im PDF-Wartungsbericht verwendet (PNG oder JPG)." />
        <div className="flex flex-wrap items-center gap-4 p-5">
          <div className="flex h-16 w-40 items-center justify-center rounded-lg border border-gray-200 bg-gray-50">
            {d.logoUrl ? <img src={d.logoUrl} alt="Firmenlogo" className="max-h-14 max-w-36 object-contain" /> : <ImageIcon className="size-6 text-gray-300" />}
          </div>
          <logo.Form method="post" encType="multipart/form-data" className="flex flex-wrap items-center gap-2">
            <input type="file" name="logo" accept="image/png,image/jpeg" className="text-sm" />
            <Button type="submit" name="intent" value="logo" size="sm" loading={logo.state !== "idle"}>
              Hochladen
            </Button>
            {d.logoUrl && (
              <Button type="submit" name="intent" value="remove-logo" size="sm" variant="ghost">
                Entfernen
              </Button>
            )}
          </logo.Form>
          {logo.data && <Alert type={logo.data.ok ? "success" : "error"} className="w-full">{logo.data.message}</Alert>}
        </div>
      </Card>

      <Card padded={false}>
        <CardHeader icon={KeyRound} title="Passwort ändern" />
        <pw.Form method="post" className="grid gap-4 p-5 sm:grid-cols-3 sm:items-end">
          <input type="hidden" name="intent" value="password" />
          <TextField label="Neues Passwort" name="password" type="password" autoComplete="new-password" minLength={8} />
          <TextField label="Wiederholen" name="password_confirm" type="password" autoComplete="new-password" />
          <Button type="submit" variant="secondary" loading={pw.state !== "idle"}>
            Passwort ändern
          </Button>
          {pw.data && <Alert type={pw.data.ok ? "success" : "error"} className="sm:col-span-3">{pw.data.message}</Alert>}
        </pw.Form>
      </Card>
    </div>
  );
}
