import { Camera, FileText, ImageIcon, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";

import { formatDateDE } from "../../../supabase/functions/_shared/time.ts";
import { Button } from "~/components/ui/button";
import { Alert, EmptyState } from "~/components/ui/display";
import { inputClass } from "~/components/ui/form";
import { ConfirmAction, Dialog } from "~/components/ui/interactive";

export type FileItem = {
  id: string;
  file_type: string;
  file_name: string;
  mime_type: string | null;
  file_size_bytes: number | null;
  description: string | null;
  created_at: string;
  url: string | null;
};

function size(bytes: number | null) {
  if (!bytes) return "";
  return bytes > 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.round(bytes / 1000)} KB`;
}

/** Upload (Kamera oder Datei) + Galerie privater Dateien. */
export function FileSection({ files, action }: { files: FileItem[]; action?: string }) {
  const fetcher = useFetcher<{ ok: boolean; message: string }>();
  const formRef = useRef<HTMLFormElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<FileItem | null>(null);
  const [selected, setSelected] = useState(0);
  const busy = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      formRef.current?.reset();
      setSelected(0);
    }
  }, [fetcher.state, fetcher.data]);

  const photos = files.filter((f) => f.file_type === "photo");
  const docs = files.filter((f) => f.file_type !== "photo");

  return (
    <div className="space-y-4">
      <fetcher.Form ref={formRef} method="post" action={action} encType="multipart/form-data" className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-4">
        <input type="hidden" name="intent" value="upload" />
        <input
          ref={cameraRef}
          type="file"
          name="files"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => setSelected(e.target.files?.length ?? 0)}
        />
        <input
          ref={fileRef}
          type="file"
          name="files"
          multiple
          accept="image/*,application/pdf,.doc,.docx,.txt"
          className="hidden"
          onChange={(e) => setSelected(e.target.files?.length ?? 0)}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={<Camera className="size-4" />} onClick={() => cameraRef.current?.click()}>
            Foto aufnehmen
          </Button>
          <Button variant="secondary" size="sm" icon={<Upload className="size-4" />} onClick={() => fileRef.current?.click()}>
            Datei auswählen
          </Button>
          <span className="text-sm text-gray-500">{selected ? `${selected} Datei(en) ausgewählt` : "Bilder, PDF – max. 15 MB"}</span>
        </div>
        {selected > 0 && (
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input name="description" placeholder="Beschreibung (optional)" className={inputClass} maxLength={300} />
            <Button type="submit" size="md" loading={busy}>
              Hochladen
            </Button>
          </div>
        )}
      </fetcher.Form>

      {fetcher.data && !fetcher.data.ok && <Alert type="error">{fetcher.data.message}</Alert>}

      {files.length === 0 ? (
        <EmptyState compact icon={ImageIcon} title="Noch keine Fotos oder Dokumente" />
      ) : (
        <>
          {photos.length > 0 && (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
              {photos.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPreview(p)}
                  className="group relative aspect-square overflow-hidden rounded-lg border border-gray-200 bg-gray-100"
                  title={p.description ?? p.file_name}
                >
                  {p.url ? (
                    <img src={p.url} alt={p.description ?? p.file_name} loading="lazy" className="size-full object-cover transition-transform group-hover:scale-105" />
                  ) : (
                    <ImageIcon className="m-auto size-6 text-gray-400" />
                  )}
                </button>
              ))}
            </div>
          )}
          {docs.length > 0 && (
            <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
              {docs.map((d) => (
                <li key={d.id} className="flex items-center gap-3 px-3 py-2.5">
                  <FileText className="size-5 shrink-0 text-gray-400" />
                  <a href={`/dateien/${d.id}`} target="_blank" rel="noreferrer" className="min-w-0 flex-1 text-sm hover:text-blue-700">
                    <span className="block truncate font-medium text-gray-900">{d.file_name}</span>
                    <span className="block truncate text-xs text-gray-500">
                      {[d.description, formatDateDE(new Date(d.created_at)), size(d.file_size_bytes)].filter(Boolean).join(" · ")}
                    </span>
                  </a>
                  {d.file_type !== "pdf_report" && (
                    <ConfirmAction
                      intent="delete-file"
                      action={action}
                      fields={{ file_id: d.id }}
                      label="Löschen"
                      triggerVariant="ghost"
                      size="sm"
                      icon={<Trash2 className="size-4" />}
                      title="Datei löschen?"
                      description={`„${d.file_name}“ wird endgültig gelöscht.`}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <Dialog open={!!preview} onClose={() => setPreview(null)} title={preview?.description || preview?.file_name || ""} size="lg">
        {preview && (
          <div className="space-y-3">
            {preview.url && <img src={preview.url} alt={preview.description ?? preview.file_name} className="max-h-[70vh] w-full rounded-lg object-contain" />}
            <div className="flex items-center justify-between text-sm text-gray-500">
              <span>{formatDateDE(new Date(preview.created_at))}</span>
              <div className="flex gap-2">
                <a href={`/dateien/${preview.id}`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
                  Original öffnen
                </a>
                <ConfirmAction
                  intent="delete-file"
                  action={action}
                  fields={{ file_id: preview.id }}
                  label="Löschen"
                  triggerVariant="ghost"
                  size="sm"
                  title="Foto löschen?"
                  description="Das Foto wird endgültig gelöscht."
                />
              </div>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
