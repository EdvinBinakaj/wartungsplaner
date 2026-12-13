// Konfiguration der Integrationen aus Umgebungsvariablen.
// Wird von der App (process.env) und den Edge Functions (Deno.env) befüllt.

export type CoreEnv = {
  appUrl: string;
  /** Geheimnis für nicht erratbare Bestätigungslinks (HMAC). */
  linkSecret: string;
  resend: { apiKey: string; from: string } | null;
  twilio: { accountSid: string; authToken: string; from: string } | null;
  whatsapp: {
    accessToken: string;
    phoneNumberId: string;
    templateName: string | null;
    templateLanguage: string;
  } | null;
  google: { clientId: string; clientSecret: string } | null;
};

export const INTEGRATION_ENV: Record<
  "resend" | "twilio" | "whatsapp" | "google_calendar",
  { required: string[]; optional: string[] }
> = {
  resend: { required: ["RESEND_API_KEY", "RESEND_FROM_EMAIL"], optional: [] },
  twilio: {
    required: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER"],
    optional: [],
  },
  whatsapp: {
    required: ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"],
    optional: ["WHATSAPP_TEMPLATE_NAME", "WHATSAPP_TEMPLATE_LANGUAGE"],
  },
  google_calendar: { required: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], optional: [] },
};

export function missingEnv(
  provider: keyof typeof INTEGRATION_ENV,
  get: (key: string) => string | undefined,
): string[] {
  return INTEGRATION_ENV[provider].required.filter((k) => !get(k)?.trim());
}

export function readCoreEnv(get: (key: string) => string | undefined): CoreEnv {
  const v = (k: string) => get(k)?.trim() || "";
  const appUrl = (v("APP_URL") || "http://localhost:5173").replace(/\/$/, "");
  return {
    appUrl,
    linkSecret: v("LINK_SECRET") || v("SUPABASE_SECRET_KEY") || v("SUPABASE_SERVICE_ROLE_KEY"),
    resend:
      v("RESEND_API_KEY") && v("RESEND_FROM_EMAIL")
        ? { apiKey: v("RESEND_API_KEY"), from: v("RESEND_FROM_EMAIL") }
        : null,
    twilio:
      v("TWILIO_ACCOUNT_SID") && v("TWILIO_AUTH_TOKEN") && v("TWILIO_FROM_NUMBER")
        ? {
            accountSid: v("TWILIO_ACCOUNT_SID"),
            authToken: v("TWILIO_AUTH_TOKEN"),
            from: v("TWILIO_FROM_NUMBER"),
          }
        : null,
    whatsapp:
      v("WHATSAPP_ACCESS_TOKEN") && v("WHATSAPP_PHONE_NUMBER_ID")
        ? {
            accessToken: v("WHATSAPP_ACCESS_TOKEN"),
            phoneNumberId: v("WHATSAPP_PHONE_NUMBER_ID"),
            templateName: v("WHATSAPP_TEMPLATE_NAME") || null,
            templateLanguage: v("WHATSAPP_TEMPLATE_LANGUAGE") || "de",
          }
        : null,
    google:
      v("GOOGLE_CLIENT_ID") && v("GOOGLE_CLIENT_SECRET")
        ? { clientId: v("GOOGLE_CLIENT_ID"), clientSecret: v("GOOGLE_CLIENT_SECRET") }
        : null,
  };
}

export function channelConfigured(env: CoreEnv, channel: "email" | "sms" | "whatsapp"): boolean {
  return channel === "email" ? !!env.resend : channel === "sms" ? !!env.twilio : !!env.whatsapp;
}

// ---------- Sichere Bestätigungslinks ----------

function base64url(bytes: ArrayBuffer): string {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Deterministischer, nicht erratbarer Token (HMAC-SHA256 über die Termin-ID). */
export async function confirmationToken(env: CoreEnv, appointmentId: string): Promise<string> {
  if (!env.linkSecret) throw new Error("Kein Geheimnis für Bestätigungslinks konfiguriert.");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.linkSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`confirm:${appointmentId}`));
  return base64url(sig);
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
