// Kurze Erfolgs-/Fehlermeldungen nach Aktionen (Toast), per signiertem Cookie.
import { createCookieSessionStorage, data, redirect } from "react-router";

import { isProduction, supabaseEnv } from "./env.server";

export type Flash = { type: "success" | "error" | "info"; message: string };

type FlashStorage = ReturnType<typeof createCookieSessionStorage<Record<string, never>, { flash: Flash }>>;
let storage: FlashStorage | null = null;
function flashStorage(): FlashStorage {
  storage ??= createCookieSessionStorage<Record<string, never>, { flash: Flash }>({
    cookie: {
      name: "__flash",
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isProduction,
      secrets: [`flash:${supabaseEnv().SUPABASE_SECRET_KEY}`],
      maxAge: 60,
    },
  });
  return storage;
}

export async function setFlash(request: Request, flash: Flash): Promise<string> {
  const s = flashStorage();
  const session = await s.getSession(request.headers.get("Cookie"));
  session.flash("flash", flash);
  return s.commitSession(session);
}

export async function getFlash(request: Request): Promise<{ flash: Flash | null; cookie: string | null }> {
  const s = flashStorage();
  const session = await s.getSession(request.headers.get("Cookie"));
  const flash = (session.get("flash") as Flash | undefined) ?? null;
  return { flash, cookie: flash ? await s.commitSession(session) : null };
}

export async function redirectWithFlash(request: Request, to: string, flash: Flash, init?: ResponseInit) {
  const headers = new Headers(init?.headers);
  headers.append("Set-Cookie", await setFlash(request, flash));
  return redirect(to, { ...init, headers });
}

export async function dataWithFlash<T>(request: Request, value: T, flash: Flash, init?: ResponseInit) {
  const headers = new Headers(init?.headers);
  headers.append("Set-Cookie", await setFlash(request, flash));
  return data(value, { ...init, headers });
}
