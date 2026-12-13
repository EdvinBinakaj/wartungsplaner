import { CheckCircle2 } from "lucide-react";
import { Form, Link, data, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/register";
import { Button } from "~/components/ui/button";
import { Alert } from "~/components/ui/display";
import { TextField } from "~/components/ui/form";
import { getSupabase } from "~/lib/auth.server";
import { getCoreEnv } from "~/lib/env.server";
import { parseForm, requiredText } from "~/lib/validation";

export const meta = () => [{ title: "Registrieren · Wartungsmanager" }];

const schema = z
  .object({
    full_name: requiredText("Name", 120),
    company_name: z.string().trim().max(200).optional(),
    email: z.email("Ungültige E-Mail-Adresse."),
    password: z.string().min(8, "Mindestens 8 Zeichen."),
    password_confirm: z.string(),
  })
  .refine((d) => d.password === d.password_confirm, {
    message: "Passwörter stimmen nicht überein.",
    path: ["password_confirm"],
  });

export async function action({ request, context }: Route.ActionArgs) {
  const parsed = parseForm(schema, await request.formData());
  if (!parsed.ok) return data({ errors: parsed.errors, values: parsed.values, done: false }, { status: 400 });
  const { email, password, full_name, company_name } = parsed.data;
  const supabase = getSupabase(context);
  const { data: result, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name, company_name },
      emailRedirectTo: `${getCoreEnv().appUrl}/auth/confirm?next=/`,
    },
  });
  if (error) {
    const msg =
      error.code === "weak_password"
        ? "Das Passwort ist zu schwach."
        : error.code === "user_already_exists"
          ? "Für diese E-Mail existiert bereits ein Konto."
          : `Registrierung fehlgeschlagen: ${error.message}`;
    return data({ errors: { _form: msg }, values: parsed.values, done: false }, { status: 400 });
  }
  if (result.user && company_name) {
    // Firmenname direkt ins Profil (Profil wird per Trigger angelegt)
    await supabase.from("profiles").update({ company_name }).eq("id", result.user.id);
  }
  return { errors: {}, values: {}, done: true, needsConfirm: !result.session };
}

export default function Register({ actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== "idle";
  const e = (actionData?.errors ?? {}) as Record<string, string>;
  const v = (actionData?.values ?? {}) as Record<string, string>;

  if (actionData?.done) {
    return (
      <div className="text-center">
        <CheckCircle2 className="mx-auto size-10 text-emerald-500" />
        <h1 className="mt-3 text-lg font-semibold">Fast geschafft</h1>
        <p className="mt-2 text-sm text-gray-600">
          {"needsConfirm" in actionData && actionData.needsConfirm
            ? "Wir haben Ihnen eine E-Mail geschickt. Bitte bestätigen Sie Ihre Adresse über den Link darin."
            : "Ihr Konto wurde angelegt."}
        </p>
        <Link to="/login" className="mt-6 inline-flex text-sm font-medium text-blue-600 hover:underline">
          Zur Anmeldung
        </Link>
      </div>
    );
  }

  return (
    <>
      <h1 className="text-xl font-semibold text-gray-900">Konto erstellen</h1>
      <p className="mt-1 text-sm text-gray-500">Für Ihren Heizungsbetrieb.</p>
      {e._form && (
        <Alert type="error" className="mt-4">
          {e._form}
        </Alert>
      )}
      <Form method="post" className="mt-6 space-y-4" noValidate>
        <TextField label="Ihr Name" name="full_name" autoComplete="name" required defaultValue={v.full_name} error={e.full_name} />
        <TextField label="Firmenname" name="company_name" autoComplete="organization" defaultValue={v.company_name} />
        <TextField label="E-Mail" name="email" type="email" autoComplete="email" required defaultValue={v.email} error={e.email} />
        <TextField label="Passwort" name="password" type="password" autoComplete="new-password" required error={e.password} hint="Mindestens 8 Zeichen" />
        <TextField label="Passwort wiederholen" name="password_confirm" type="password" autoComplete="new-password" required error={e.password_confirm} />
        <Button type="submit" className="w-full" loading={busy}>
          Registrieren
        </Button>
      </Form>
      <p className="mt-6 text-center text-sm text-gray-500">
        Bereits registriert?{" "}
        <Link to="/login" className="font-medium text-blue-600 hover:underline">
          Anmelden
        </Link>
      </p>
    </>
  );
}
