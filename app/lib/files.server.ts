// Private Dateien im Bucket "maintenance-files".
// Pfad: <user_id>/<bereich>/<uuid>-<dateiname> – die Storage-Policies erlauben
// nur Zugriff auf den eigenen Ordner. Zugriff nur über kurzlebige Signed URLs.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { SessionUser } from "./context";

export const BUCKET = "maintenance-files";
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED = /^(image\/(jpeg|png|webp|heic|heif|gif)|application\/pdf|text\/plain|application\/(msword|vnd\.openxmlformats-officedocument\.[\w.]+))$/;

export type AttachmentLinks = {
  customer_id?: string | null;
  heating_system_id?: string | null;
  appointment_id?: string | null;
  report_id?: string | null;
};

function safeName(name: string) {
  const cleaned = name.normalize("NFKD").replace(/[^\w.-]+/g, "_").replace(/_+/g, "_");
  return cleaned.slice(-80) || "datei";
}

export async function uploadAttachments(
  supabase: SupabaseClient,
  user: SessionUser,
  files: File[],
  links: AttachmentLinks,
  description: string | null,
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const valid = files.filter((f) => f && f.size > 0);
  if (!valid.length) return { ok: false, error: "Bitte eine Datei auswählen." };
  for (const f of valid) {
    if (f.size > MAX_FILE_BYTES) return { ok: false, error: `${f.name}: Datei ist größer als 15 MB.` };
    if (!ALLOWED.test(f.type)) return { ok: false, error: `${f.name}: Dateityp ${f.type || "unbekannt"} wird nicht unterstützt.` };
  }
  const area = links.report_id ? "reports" : links.heating_system_id ? "systems" : links.appointment_id ? "appointments" : "customers";
  let count = 0;
  for (const f of valid) {
    const path = `${user.id}/${area}/${crypto.randomUUID()}-${safeName(f.name)}`;
    const up = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type, upsert: false });
    if (up.error) return { ok: false, error: `Upload fehlgeschlagen: ${up.error.message}` };
    const { error } = await supabase.from("attachments").insert({
      user_id: user.id,
      ...links,
      file_type: f.type.startsWith("image/") ? "photo" : "document",
      file_name: f.name.slice(0, 200),
      file_path: path,
      mime_type: f.type,
      file_size_bytes: f.size,
      description,
    });
    if (error) {
      await supabase.storage.from(BUCKET).remove([path]);
      return { ok: false, error: `Speichern fehlgeschlagen: ${error.message}` };
    }
    count++;
  }
  return { ok: true, count };
}

export type AttachmentRow = {
  id: string;
  file_type: string;
  file_name: string;
  file_path: string;
  mime_type: string | null;
  file_size_bytes: number | null;
  description: string | null;
  created_at: string;
  report_id?: string | null;
  heating_system_id?: string | null;
};

/** Signierte Vorschau-URLs (1 Stunde gültig) für Bilder. */
export async function withSignedUrls<T extends AttachmentRow>(supabase: SupabaseClient, rows: T[]) {
  const images = rows.filter((r) => r.file_type === "photo");
  const urls = new Map<string, string>();
  if (images.length) {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrls(images.map((r) => r.file_path), 3600);
    data?.forEach((d, i) => d.signedUrl && urls.set(images[i].id, d.signedUrl));
  }
  return rows.map((r) => ({ ...r, url: urls.get(r.id) ?? null }));
}

export async function deleteAttachment(supabase: SupabaseClient, id: string) {
  const { data } = await supabase.from("attachments").select("id, file_path").eq("id", id).maybeSingle();
  if (!data) return { ok: false as const, error: "Datei nicht gefunden." };
  const rm = await supabase.storage.from(BUCKET).remove([data.file_path]);
  if (rm.error) return { ok: false as const, error: rm.error.message };
  await supabase.from("attachments").delete().eq("id", id);
  return { ok: true as const };
}

/** Gemeinsamer Action-Handler für Upload/Löschen in verschiedenen Seiten. */
export async function handleFileIntent(
  supabase: SupabaseClient,
  user: SessionUser,
  fd: FormData,
  links: AttachmentLinks,
): Promise<{ ok: boolean; message: string } | null> {
  const intent = fd.get("intent");
  if (intent === "upload") {
    const files = fd.getAll("files").filter((f): f is File => f instanceof File);
    const description = String(fd.get("description") ?? "").trim() || null;
    const r = await uploadAttachments(supabase, user, files, links, description);
    return r.ok ? { ok: true, message: `${r.count} Datei(en) hochgeladen.` } : { ok: false, message: r.error };
  }
  if (intent === "delete-file") {
    const r = await deleteAttachment(supabase, String(fd.get("file_id")));
    return r.ok ? { ok: true, message: "Datei gelöscht." } : { ok: false, message: r.error };
  }
  return null;
}
