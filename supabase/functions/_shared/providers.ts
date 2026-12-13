// Versand über Resend (E-Mail), Twilio (SMS) und WhatsApp Business Cloud API.
// Keine Simulation: Ohne Konfiguration oder bei API-Fehlern wird ein Fehler gemeldet.
import type { CoreEnv } from "./config.ts";

export type SendResult =
  | { ok: true; providerId: string | null }
  | { ok: false; error: string; transient: boolean };

const TIMEOUT_MS = 15_000;

async function http(url: string, init: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

function networkError(e: unknown): SendResult {
  return {
    ok: false,
    error: `Netzwerkfehler: ${e instanceof Error ? e.message : String(e)}`,
    transient: true,
  };
}

const isTransient = (status: number) => status === 429 || status >= 500;

/** Deutsche Rufnummern in E.164 umwandeln (+49…). */
export function toE164(phone: string, defaultCountry = "49"): string | null {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 6) return null;
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  if (digits.startsWith("0")) return `+${defaultCountry}${digits.slice(1)}`;
  return `+${digits}`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function textToHtml(text: string, brand: string): string {
  const body = escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#2563eb">$1</a>')
    .replace(/\n/g, "<br>");
  return `<!doctype html><html lang="de"><body style="margin:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#111827">
<div style="max-width:560px;margin:24px auto;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:28px;line-height:1.55;font-size:15px">
${body}
<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0 12px">
<div style="font-size:12px;color:#6b7280">${escapeHtml(brand)}</div>
</div></body></html>`;
}

export type Attachment = { filename: string; content: Uint8Array };

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export async function sendEmail(
  env: CoreEnv,
  msg: {
    to: string;
    subject: string;
    text: string;
    brand: string;
    replyTo?: string | null;
    attachments?: Attachment[];
    idempotencyKey?: string;
  },
): Promise<SendResult> {
  if (!env.resend) return { ok: false, error: "Resend ist nicht konfiguriert.", transient: false };
  try {
    const res = await http("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.resend.apiKey}`,
        "Content-Type": "application/json",
        ...(msg.idempotencyKey ? { "Idempotency-Key": msg.idempotencyKey.slice(0, 256) } : {}),
      },
      body: JSON.stringify({
        from: env.resend.from,
        to: [msg.to],
        subject: msg.subject,
        text: msg.text,
        html: textToHtml(msg.text, msg.brand),
        ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
        ...(msg.attachments?.length
          ? {
              attachments: msg.attachments.map((a) => ({
                filename: a.filename,
                content: toBase64(a.content),
              })),
            }
          : {}),
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) {
      return {
        ok: false,
        error: `Resend ${res.status}: ${json.message ?? res.statusText}`,
        transient: isTransient(res.status),
      };
    }
    return { ok: true, providerId: json.id ?? null };
  } catch (e) {
    return networkError(e);
  }
}

export async function sendSms(env: CoreEnv, to: string, text: string): Promise<SendResult> {
  if (!env.twilio) return { ok: false, error: "Twilio ist nicht konfiguriert.", transient: false };
  const number = toE164(to);
  if (!number) return { ok: false, error: `Ungültige Telefonnummer: ${to}`, transient: false };
  try {
    const { accountSid, authToken, from } = env.twilio;
    const res = await http(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${btoa(`${accountSid}:${authToken}`)}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ To: number, From: from, Body: text }).toString(),
      },
    );
    const json = (await res.json().catch(() => ({}))) as { sid?: string; message?: string };
    if (!res.ok) {
      return {
        ok: false,
        error: `Twilio ${res.status}: ${json.message ?? res.statusText}`,
        transient: isTransient(res.status),
      };
    }
    return { ok: true, providerId: json.sid ?? null };
  } catch (e) {
    return networkError(e);
  }
}

/**
 * WhatsApp Business Cloud API.
 * Für vom Betrieb gestartete Nachrichten verlangt Meta eine freigegebene Vorlage
 * (WHATSAPP_TEMPLATE_NAME mit genau einem Textparameter {{1}}). Ohne Vorlage wird
 * eine Textnachricht gesendet – das funktioniert nur innerhalb von 24 h nach der
 * letzten Kundennachricht; andernfalls meldet Meta einen Fehler.
 */
export async function sendWhatsApp(env: CoreEnv, to: string, text: string): Promise<SendResult> {
  if (!env.whatsapp) return { ok: false, error: "WhatsApp ist nicht konfiguriert.", transient: false };
  const number = toE164(to);
  if (!number) return { ok: false, error: `Ungültige Telefonnummer: ${to}`, transient: false };
  const wa = env.whatsapp;
  const payload = wa.templateName
    ? {
        messaging_product: "whatsapp",
        to: number.slice(1),
        type: "template",
        template: {
          name: wa.templateName,
          language: { code: wa.templateLanguage },
          components: [
            {
              type: "body",
              parameters: [{ type: "text", text: text.replace(/\s*\n\s*/g, " ").slice(0, 1000) }],
            },
          ],
        },
      }
    : {
        messaging_product: "whatsapp",
        to: number.slice(1),
        type: "text",
        text: { body: text, preview_url: true },
      };
  try {
    const res = await http(`https://graph.facebook.com/v21.0/${wa.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${wa.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as {
      messages?: { id: string }[];
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        error: `WhatsApp ${res.status}: ${json.error?.message ?? res.statusText}`,
        transient: isTransient(res.status),
      };
    }
    return { ok: true, providerId: json.messages?.[0]?.id ?? null };
  } catch (e) {
    return networkError(e);
  }
}
