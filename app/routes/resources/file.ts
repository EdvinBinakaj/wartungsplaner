// Private Datei öffnen: Besitz über RLS prüfen, dann auf kurzlebige Signed URL umleiten.
import { data, redirect } from "react-router";

import type { Route } from "./+types/file";
import { requireAuthMiddleware } from "~/lib/auth.server";
import { supabaseContext } from "~/lib/context";
import { BUCKET } from "~/lib/files.server";

export const middleware: Route.MiddlewareFunction[] = [requireAuthMiddleware];

export async function loader({ params, context }: Route.LoaderArgs) {
  const supabase = context.get(supabaseContext)!;
  const { data: file } = await supabase.from("attachments").select("file_path, file_name").eq("id", params.id).maybeSingle();
  if (!file) throw data("Datei nicht gefunden.", { status: 404 });
  const { data: signed, error } = await supabase.storage.from(BUCKET).createSignedUrl(file.file_path, 300);
  if (error || !signed) throw data("Datei konnte nicht geladen werden.", { status: 502 });
  return redirect(signed.signedUrl, { headers: { "Cache-Control": "no-store" } });
}
