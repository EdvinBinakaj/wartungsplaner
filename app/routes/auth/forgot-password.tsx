import { Form, Link, useNavigation } from "react-router";

import type { Route } from "./+types/forgot-password";
import { Button } from "~/components/ui/button";
import { Alert } from "~/components/ui/display";
import { TextField } from "~/components/ui/form";
import { getSupabase } from "~/lib/auth.server";
import { getCoreEnv } from "~/lib/env.server";

export const meta = () => [{ title: "Passwort vergessen · Wartungsmanager" }];

export async function action({ request, context }: Route.ActionArgs) {
  const email = String((await request.formData()).get("email") ?? "").trim();
  if (email) {
    await getSupabase(context).auth.resetPasswordForEmail(email, {
      redirectTo: `${getCoreEnv().appUrl}/auth/confirm?next=/passwort-neu`,
    });
  }
  // Immer gleiche Antwort – verrät nicht, ob ein Konto existiert
  return { sent: true };
}

export default function ForgotPassword({ actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== "idle";
  return (
    <>
      <h1 className="text-xl font-semibold text-gray-900">Passwort vergessen</h1>
      <p className="mt-1 text-sm text-gray-500">Wir senden Ihnen einen Link zum Zurücksetzen.</p>
      {actionData?.sent ? (
        <Alert type="success" className="mt-6">
          Falls ein Konto mit dieser E-Mail existiert, haben wir einen Link verschickt. Bitte prüfen Sie Ihr Postfach.
        </Alert>
      ) : (
        <Form method="post" className="mt-6 space-y-4">
          <TextField label="E-Mail" name="email" type="email" autoComplete="email" required autoFocus />
          <Button type="submit" className="w-full" loading={busy}>
            Link senden
          </Button>
        </Form>
      )}
      <p className="mt-6 text-center text-sm">
        <Link to="/login" className="text-blue-600 hover:underline">
          Zurück zur Anmeldung
        </Link>
      </p>
    </>
  );
}
