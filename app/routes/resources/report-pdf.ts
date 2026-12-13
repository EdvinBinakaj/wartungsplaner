// PDF eines Wartungsprotokolls ausliefern (wird bei Bedarf erzeugt).
import { data } from "react-router";

import type { Route } from "./+types/report-pdf";
import { requireAuthMiddleware } from "~/lib/auth.server";
import { supabaseContext, userContext } from "~/lib/context";
import { BUCKET } from "~/lib/files.server";
import { generateReportPdf } from "~/lib/reports.server";

export const middleware: Route.MiddlewareFunction[] = [requireAuthMiddleware];

export async function loader({ params, context }: Route.LoaderArgs) {
  const supabase = context.get(supabaseContext)!;
  const user = context.get(userContext)!;
  const { data: report } = await supabase.from("maintenance_reports").select("id").eq("id", params.id).maybeSingle();
  if (!report) throw data("Protokoll nicht gefunden.", { status: 404 });

  const { data: att } = await supabase.from("attachments").select("file_path, file_name").eq("report_id", params.id).eq("file_type", "pdf_report").maybeSingle();
  let bytes: Uint8Array | null = null;
  let name = att?.file_name ?? "Wartungsprotokoll.pdf";
  if (att) {
    const dl = await supabase.storage.from(BUCKET).download(att.file_path);
    if (dl.data) bytes = new Uint8Array(await dl.data.arrayBuffer());
  }
  if (!bytes) {
    const gen = await generateReportPdf(supabase, user, params.id);
    if (!gen.ok) throw data(`PDF konnte nicht erstellt werden: ${gen.error}`, { status: 500 });
    bytes = gen.bytes;
    name = gen.fileName;
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${name.replace(/[^\w.-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
