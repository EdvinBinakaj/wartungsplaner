// OAuth-State für Google: zufälliger Wert im signierten, httpOnly-Cookie (CSRF-Schutz).
import { createCookie } from "react-router";

import { supabaseEnv } from "./env.server";
import { sha256Hex } from "../../supabase/functions/_shared/config.ts";

let cookie: ReturnType<typeof createCookie> | null = null;
async function stateCookie() {
  if (!cookie) {
    const secret = await sha256Hex(`oauth-state:${supabaseEnv().SUPABASE_SECRET_KEY}`);
    cookie = createCookie("__oauth_state", {
      httpOnly: true,
      sameSite: "lax",
      path: "/einstellungen",
      maxAge: 600,
      secure: process.env.NODE_ENV === "production",
      secrets: [secret],
    });
  }
  return cookie;
}

export async function createOAuthState(userId: string) {
  const state = `${crypto.randomUUID()}.${userId.slice(0, 8)}`;
  return { state, setCookie: await (await stateCookie()).serialize(state) };
}

export async function verifyOAuthState(request: Request, state: string | null) {
  const c = await stateCookie();
  const expected = await c.parse(request.headers.get("Cookie"));
  const clear = await c.serialize("", { maxAge: 0 });
  return { ok: !!state && typeof expected === "string" && expected === state, clear };
}
