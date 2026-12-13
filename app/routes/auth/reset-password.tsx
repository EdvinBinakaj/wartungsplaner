import { Form, Link, data, redirect, useNavigation } from "react-router";

import type { Route } from "./+types/reset-password";
import { Button } from "~/components/ui/button";
import { Alert } from "~/components/ui/display";
import { TextField } from "~/components/ui/form";
import { getSupabase } from "~/lib/auth.server";

export const meta = () => [{ title: "Neues Passwort · Wartungsmanager" }];

export async function loader({ context }: Route.LoaderArgs) {
  const { data: claims } = await getSupabase(context).auth.getClaims();
  return { hasSession: !!claims?.claims?.sub };
}

export async function action({ request, context }: Route.ActionArgs) {
  const fd = await request.formData();
  const password = String(fd.get("password") ?? "");
  if (password.length < 8) return data({ error: "Mindestens 8 Zeichen." }, { status: 400 });
  if (password !== fd.get("password_confirm")) return data({ error: "Passwörter stimmen nicht überein." }, { status: 400 });
  const supabase = getSupabase(context);
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return data({ error: `Passwort konnte nicht geändert werden: ${error.message}` }, { status: 400 });
  await supabase.auth.signOut({ scope: "others" });
  return redirect("/");
}

export default function ResetPassword({ loaderData, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== "idle";
  if (!loaderData.hasSession) {
    return (
      <>
        <h1 className="text-xl font-semibold">Link ungültig</h1>
        <p className="mt-2 text-sm text-gray-600">
          Der Link ist abgelaufen oder wurde bereits verwendet. Fordern Sie einen neuen Link an.
        </p>
        <Link to="/passwort-vergessen" className="mt-6 inline-flex text-sm font-medium text-blue-600 hover:underline">
          Neuen Link anfordern
        </Link>
      </>
    );
  }
  return (
    <>
      <h1 className="text-xl font-semibold text-gray-900">Neues Passwort festlegen</h1>
      {actionData?.error && (
        <Alert type="error" className="mt-4">
          {actionData.error}
        </Alert>
      )}
      <Form method="post" className="mt-6 space-y-4">
        <TextField label="Neues Passwort" name="password" type="password" autoComplete="new-password" required hint="Mindestens 8 Zeichen" />
        <TextField label="Passwort wiederholen" name="password_confirm" type="password" autoComplete="new-password" required />
        <Button type="submit" className="w-full" loading={busy}>
          Passwort speichern
        </Button>
      </Form>
    </>
  );
}
