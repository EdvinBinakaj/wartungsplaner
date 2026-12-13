import { Form, Link, data, redirect, useNavigation, useSearchParams } from "react-router";

import type { Route } from "./+types/login";
import { Button } from "~/components/ui/button";
import { Alert } from "~/components/ui/display";
import { TextField } from "~/components/ui/form";
import { getSupabase, safeNext } from "~/lib/auth.server";

export const meta = () => [{ title: "Anmelden · Wartungsmanager" }];

export async function action({ request, context }: Route.ActionArgs) {
  const fd = await request.formData();
  const email = String(fd.get("email") ?? "").trim();
  const password = String(fd.get("password") ?? "");
  if (!email || !password) return data({ error: "Bitte E-Mail und Passwort eingeben.", email }, { status: 400 });

  const { error } = await getSupabase(context).auth.signInWithPassword({ email, password });
  if (error) {
    const msg =
      error.code === "email_not_confirmed"
        ? "Bitte bestätigen Sie zuerst Ihre E-Mail-Adresse über den Link in der Bestätigungs-E-Mail."
        : error.code === "invalid_credentials"
          ? "E-Mail oder Passwort ist falsch."
          : "Anmeldung fehlgeschlagen. Bitte später erneut versuchen.";
    return data({ error: msg, email }, { status: 400 });
  }
  return redirect(safeNext(fd.get("next")));
}

export default function Login({ actionData }: Route.ComponentProps) {
  const [params] = useSearchParams();
  const busy = useNavigation().state !== "idle";
  const notice = params.get("hinweis");
  return (
    <>
      <h1 className="text-xl font-semibold text-gray-900">Anmelden</h1>
      <p className="mt-1 text-sm text-gray-500">Willkommen zurück.</p>
      {notice === "passwort" && (
        <Alert type="success" className="mt-4">
          Ihr Passwort wurde geändert. Bitte melden Sie sich an.
        </Alert>
      )}
      {notice === "bestaetigt" && (
        <Alert type="success" className="mt-4">
          E-Mail bestätigt. Sie können sich jetzt anmelden.
        </Alert>
      )}
      {actionData?.error && (
        <Alert type="error" className="mt-4">
          {actionData.error}
        </Alert>
      )}
      <Form method="post" className="mt-6 space-y-4">
        <input type="hidden" name="next" value={params.get("next") ?? "/"} />
        <TextField label="E-Mail" name="email" type="email" autoComplete="email" required defaultValue={actionData?.email} autoFocus />
        <TextField label="Passwort" name="password" type="password" autoComplete="current-password" required />
        <div className="flex justify-end">
          <Link to="/passwort-vergessen" className="text-sm text-blue-600 hover:underline">
            Passwort vergessen?
          </Link>
        </div>
        <Button type="submit" className="w-full" loading={busy}>
          Anmelden
        </Button>
      </Form>
      <p className="mt-6 text-center text-sm text-gray-500">
        Noch kein Konto?{" "}
        <Link to="/registrieren" className="font-medium text-blue-600 hover:underline">
          Registrieren
        </Link>
      </p>
    </>
  );
}
