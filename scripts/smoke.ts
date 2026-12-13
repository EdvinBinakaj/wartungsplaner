// Smoke-Test: meldet sich mit dem lokalen Testbenutzer an und ruft alle Seiten ab.
// Gibt nur Status/Fehler aus – keine Zugangsdaten.
// Aufruf: node scripts/smoke.ts http://localhost:5173 [pfad ...]
import { readFileSync } from "node:fs";
import { createServerClient } from "@supabase/ssr";

process.loadEnvFile(".env");
const base = process.argv[2] ?? "http://localhost:5173";
const users = JSON.parse(readFileSync(".test-users.local.json", "utf8")) as Array<{ email: string; password: string }>;
const jar = new Map<string, string>();
const sb = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
  cookies: {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    setAll: (list) => list.forEach((c) => (c.value ? jar.set(c.name, c.value) : jar.delete(c.name))),
  },
});
const { error } = await sb.auth.signInWithPassword({ email: users[0].email, password: users[0].password });
if (error) throw new Error(`Login fehlgeschlagen: ${error.message}`);
const cookie = [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ");

const paths = process.argv.slice(3).length
  ? process.argv.slice(3)
  : ["/", "/kalender", "/kalender?ansicht=tag", "/kalender?ansicht=monat", "/kunden", "/kunden/neu", "/anlagen", "/anlagen/neu", "/planung", "/termine/neu", "/protokolle", "/benachrichtigungen", "/einstellungen", "/einstellungen/wartung", "/einstellungen/benachrichtigungen", "/einstellungen/integrationen", "/einstellungen/arbeitszeiten", "/einstellungen/datenschutz", "/export"];
for (const p of paths) {
  const res = await fetch(base + p, { redirect: "manual", headers: { cookie } });
  const body = await res.text();
  const err = res.status >= 400 ? body.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 400) : "";
  console.log(String(res.status).padEnd(4), p, res.headers.get("location") ?? "", err);
}
