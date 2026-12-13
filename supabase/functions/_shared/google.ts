// Google Calendar API (OAuth 2.0) – Termine schreiben, Belegung lesen,
// Änderungen aus Google übernehmen. Tokens liegen in integration_secrets
// (nur service_role), niemals im Browser.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { CoreEnv } from "./config.ts";
import type { Interval } from "./scheduling.ts";
import type { Appointment, Customer, HeatingSystem, Integration } from "./types.ts";

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
  "openid",
  "email",
];

const API = "https://www.googleapis.com/calendar/v3";

type Tokens = { access_token: string; refresh_token: string; expires_at: number };

export class GoogleError extends Error {
  status: number;
  reauth: boolean;
  constructor(message: string, status: number, reauth = false) {
    super(message);
    this.status = status;
    this.reauth = reauth;
  }
}

export function googleAuthUrl(env: CoreEnv, state: string): string {
  if (!env.google) throw new Error("Google ist nicht konfiguriert.");
  const params = new URLSearchParams({
    client_id: env.google.clientId,
    redirect_uri: `${env.appUrl}/einstellungen/google/callback`,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    scope: GOOGLE_SCOPES.join(" "),
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export async function exchangeCode(env: CoreEnv, code: string) {
  if (!env.google) throw new Error("Google ist nicht konfiguriert.");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.google.clientId,
      client_secret: env.google.clientSecret,
      redirect_uri: `${env.appUrl}/einstellungen/google/callback`,
      grant_type: "authorization_code",
    }),
  });
  const json = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    id_token?: string;
    error_description?: string;
  };
  if (!res.ok || !json.access_token || !json.refresh_token) {
    throw new Error(json.error_description ?? "Google hat keinen Zugriff gewährt.");
  }
  let email: string | null = null;
  if (json.id_token) {
    try {
      const payload = JSON.parse(atob(json.id_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      email = payload.email ?? null;
    } catch {
      email = null;
    }
  }
  return {
    tokens: {
      access_token: json.access_token,
      refresh_token: json.refresh_token,
      expires_at: Date.now() + (json.expires_in ?? 3600) * 1000,
    } satisfies Tokens,
    email,
  };
}

export async function getGoogleIntegration(
  admin: SupabaseClient,
  userId: string,
): Promise<Integration | null> {
  const { data } = await admin
    .from("integrations")
    .select("*")
    .eq("user_id", userId)
    .eq("provider", "google_calendar")
    .maybeSingle();
  return data && data.is_connected && data.is_active ? (data as Integration) : null;
}

async function markDisconnected(admin: SupabaseClient, integration: Integration, error: string) {
  await admin
    .from("integrations")
    .update({ is_connected: false, last_error: error })
    .eq("id", integration.id);
}

async function accessToken(admin: SupabaseClient, env: CoreEnv, integration: Integration) {
  if (!env.google) throw new GoogleError("Google ist nicht konfiguriert (GOOGLE_CLIENT_ID fehlt).", 0);
  const { data } = await admin
    .from("integration_secrets")
    .select("secrets")
    .eq("integration_id", integration.id)
    .maybeSingle();
  const tokens = data?.secrets as Tokens | undefined;
  if (!tokens?.refresh_token) {
    await markDisconnected(admin, integration, "Keine gültigen Zugangsdaten. Bitte neu verbinden.");
    throw new GoogleError("Google-Konto nicht verbunden.", 401, true);
  }
  if (tokens.expires_at - 60_000 > Date.now()) return tokens.access_token;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.google.clientId,
      client_secret: env.google.clientSecret,
      refresh_token: tokens.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
  };
  if (!res.ok || !json.access_token) {
    if (json.error === "invalid_grant") {
      await markDisconnected(admin, integration, "Google-Zugriff wurde widerrufen. Bitte neu verbinden.");
      throw new GoogleError("Google-Zugriff widerrufen.", 401, true);
    }
    throw new GoogleError(`Token-Erneuerung fehlgeschlagen (${res.status}).`, res.status);
  }
  const updated: Tokens = {
    ...tokens,
    access_token: json.access_token,
    expires_at: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
  await admin
    .from("integration_secrets")
    .update({ secrets: updated, updated_at: new Date().toISOString() })
    .eq("integration_id", integration.id);
  return updated.access_token;
}

async function gapi<T>(
  admin: SupabaseClient,
  env: CoreEnv,
  integration: Integration,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: T | null }> {
  const token = await accessToken(admin, env, integration);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(`${API}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    const body = res.status === 204 ? null : ((await res.json().catch(() => null)) as T | null);
    if (!res.ok && res.status !== 404 && res.status !== 409 && res.status !== 410) {
      const msg = (body as { error?: { message?: string } } | null)?.error?.message ?? res.statusText;
      throw new GoogleError(`Google Kalender ${res.status}: ${msg}`, res.status);
    }
    return { status: res.status, body };
  } catch (e) {
    if (e instanceof GoogleError) throw e;
    throw new GoogleError(`Google Kalender nicht erreichbar: ${e instanceof Error ? e.message : e}`, 0);
  } finally {
    clearTimeout(timer);
  }
}

const calendarId = (i: Integration) =>
  encodeURIComponent(String((i.settings as { calendar_id?: string }).calendar_id || "primary"));

/** Google erlaubt eigene Event-IDs (base32hex) → UUID ohne Bindestriche, idempotent. */
export const eventIdFor = (appointmentId: string) => `wm${appointmentId.replace(/-/g, "")}`;

type GEvent = {
  id: string;
  etag: string;
  status: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  extendedProperties?: { private?: Record<string, string> };
  updated?: string;
};

export type EventContext = {
  appointment: Appointment;
  customer: Pick<Customer, "first_name" | "last_name" | "company_name" | "street" | "house_number" | "postal_code" | "city" | "phone" | "mobile_phone">;
  system: Pick<HeatingSystem, "system_name" | "manufacturer" | "model"> | null;
};

function eventBody(env: CoreEnv, { appointment: a, customer: c, system: s }: EventContext) {
  const name = c.company_name || `${c.first_name} ${c.last_name}`;
  const address = [[c.street, c.house_number].filter(Boolean).join(" "), [c.postal_code, c.city].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  const anlage = s ? [s.system_name, s.manufacturer, s.model].filter(Boolean).join(" · ") : "";
  return {
    summary: `${a.title}: ${name}`,
    location: address || undefined,
    description: [
      anlage && `Anlage: ${anlage}`,
      (c.mobile_phone || c.phone) && `Telefon: ${c.mobile_phone || c.phone}`,
      a.description,
      `${env.appUrl}/termine/${a.id}`,
    ]
      .filter(Boolean)
      .join("\n"),
    start: { dateTime: a.starts_at, timeZone: "Europe/Berlin" },
    end: { dateTime: a.ends_at, timeZone: "Europe/Berlin" },
    extendedProperties: { private: { wartungAppointmentId: a.id } },
    reminders: { useDefault: true },
  };
}

export type SyncOutcome =
  | { status: "synced"; eventId: string; etag: string }
  | { status: "deleted" }
  | { status: "not_connected" }
  | { status: "failed"; error: string; reauth: boolean };

/** Termin in Google anlegen, aktualisieren oder (bei Absage) entfernen und Status speichern. */
export async function syncAppointmentToGoogle(
  admin: SupabaseClient,
  env: CoreEnv,
  ctx: EventContext,
): Promise<SyncOutcome> {
  const a = ctx.appointment;
  const integration = await getGoogleIntegration(admin, a.user_id);
  if (!integration || !env.google) {
    await admin
      .from("appointments")
      .update({ calendar_sync_status: "not_connected" })
      .eq("id", a.id);
    return { status: "not_connected" };
  }
  const cal = calendarId(integration);
  const eventId = a.calendar_event_id || eventIdFor(a.id);

  try {
    if (a.status === "cancelled") {
      if (a.calendar_event_id) {
        await gapi(admin, env, integration, `/calendars/${cal}/events/${eventId}`, { method: "DELETE" });
      }
      await admin
        .from("appointments")
        .update({
          calendar_sync_status: "deleted",
          calendar_last_synced_at: new Date().toISOString(),
          calendar_last_error: null,
          calendar_event_etag: null,
        })
        .eq("id", a.id);
      return { status: "deleted" };
    }

    const body = eventBody(env, ctx);
    let res = await gapi<GEvent>(admin, env, integration, `/calendars/${cal}/events/${eventId}`, {
      method: "PATCH",
      body: JSON.stringify({ ...body, status: "confirmed" }),
    });
    if (res.status === 404 || res.status === 410) {
      res = await gapi<GEvent>(admin, env, integration, `/calendars/${cal}/events`, {
        method: "POST",
        body: JSON.stringify({ id: eventId, ...body }),
      });
      if (res.status === 409) {
        // existiert bereits (z.B. doppelter Aufruf) → erneut aktualisieren
        res = await gapi<GEvent>(admin, env, integration, `/calendars/${cal}/events/${eventId}`, {
          method: "PATCH",
          body: JSON.stringify({ ...body, status: "confirmed" }),
        });
      }
    }
    if (!res.body?.id) throw new GoogleError(`Unerwartete Antwort von Google (${res.status}).`, res.status);

    await admin
      .from("appointments")
      .update({
        calendar_event_id: res.body.id,
        calendar_event_etag: res.body.etag,
        calendar_sync_status: "synced",
        calendar_last_synced_at: new Date().toISOString(),
        calendar_last_error: null,
      })
      .eq("id", a.id);
    return { status: "synced", eventId: res.body.id, etag: res.body.etag };
  } catch (e) {
    const err = e instanceof GoogleError ? e : new GoogleError(String(e), 0);
    await admin
      .from("appointments")
      .update({ calendar_sync_status: "failed", calendar_last_error: err.message })
      .eq("id", a.id);
    await admin.from("integrations").update({ last_error: err.message }).eq("id", integration.id);
    return { status: "failed", error: err.message, reauth: err.reauth };
  }
}

/** Belegte Zeiten aus Google (FreeBusy) – null, wenn nicht verbunden. */
export async function googleBusy(
  admin: SupabaseClient,
  env: CoreEnv,
  userId: string,
  from: Date,
  to: Date,
): Promise<Interval[] | null> {
  const integration = await getGoogleIntegration(admin, userId);
  if (!integration || !env.google) return null;
  const id = String((integration.settings as { calendar_id?: string }).calendar_id || "primary");
  const res = await gapi<{ calendars: Record<string, { busy: { start: string; end: string }[] }> }>(
    admin,
    env,
    integration,
    "/freeBusy",
    {
      method: "POST",
      body: JSON.stringify({
        timeMin: from.toISOString(),
        timeMax: to.toISOString(),
        timeZone: "Europe/Berlin",
        items: [{ id }],
      }),
    },
  );
  const busy = res.body?.calendars?.[id]?.busy ?? [];
  return busy.map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end), label: "Google" }));
}

export type PulledChange = {
  appointmentId: string;
  kind: "moved" | "cancelled";
  startsAt?: string;
  endsAt?: string;
  etag: string;
};

/**
 * Änderungen aus Google übernehmen (inkrementell per syncToken).
 * Eigene Schreibvorgänge werden über den gespeicherten etag erkannt
 * und ignoriert → keine Synchronisierungsschleifen.
 */
export async function pullGoogleChanges(
  admin: SupabaseClient,
  env: CoreEnv,
  userId: string,
): Promise<PulledChange[] | null> {
  const integration = await getGoogleIntegration(admin, userId);
  if (!integration || !env.google) return null;
  const settings = integration.settings as { sync_token?: string };
  const cal = calendarId(integration);
  const changes: PulledChange[] = [];
  let pageToken: string | undefined;
  let syncToken = settings.sync_token;
  let nextSyncToken: string | undefined;

  for (let page = 0; page < 20; page++) {
    const params = new URLSearchParams({ maxResults: "250", showDeleted: "true", singleEvents: "true" });
    if (pageToken) params.set("pageToken", pageToken);
    if (syncToken) params.set("syncToken", syncToken);
    else params.set("timeMin", new Date(Date.now() - 30 * 86_400_000).toISOString());

    const res = await gapi<{ items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string }>(
      admin,
      env,
      integration,
      `/calendars/${cal}/events?${params}`,
    );
    if (res.status === 410) {
      // Sync-Token abgelaufen → einmal vollständig neu einlesen
      syncToken = undefined;
      pageToken = undefined;
      continue;
    }
    for (const ev of res.body?.items ?? []) {
      const appointmentId = ev.extendedProperties?.private?.wartungAppointmentId;
      if (!appointmentId) continue;
      if (ev.status === "cancelled") {
        changes.push({ appointmentId, kind: "cancelled", etag: ev.etag });
      } else if (ev.start?.dateTime && ev.end?.dateTime) {
        changes.push({
          appointmentId,
          kind: "moved",
          startsAt: new Date(ev.start.dateTime).toISOString(),
          endsAt: new Date(ev.end.dateTime).toISOString(),
          etag: ev.etag,
        });
      }
    }
    pageToken = res.body?.nextPageToken;
    nextSyncToken = res.body?.nextSyncToken ?? nextSyncToken;
    if (!pageToken) break;
  }

  await admin
    .from("integrations")
    .update({
      settings: { ...integration.settings, sync_token: nextSyncToken ?? settings.sync_token },
      last_sync_at: new Date().toISOString(),
      last_error: null,
    })
    .eq("id", integration.id);
  return changes;
}
