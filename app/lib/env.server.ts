// Umgebungsvariablen – nur serverseitig. Der Secret Key verlässt nie den Server.
import { INTEGRATION_ENV, missingEnv, readCoreEnv, type CoreEnv } from "../../supabase/functions/_shared/config.ts";

try {
  // Lädt .env in process.env (bestehende Variablen werden nicht überschrieben)
  process.loadEnvFile(".env");
} catch {
  // Keine .env – Variablen kommen aus der Umgebung (z.B. Docker/Hosting)
}

const PLACEHOLDERS = new Set(["https://ID.supabase.co", "PUBLISHABLE_KEY", "SECRET_KEY"]);

export class ConfigError extends Error {
  constructor(public missing: string[]) {
    super(
      `Konfiguration unvollständig: ${missing.join(", ")}. ` +
        "Bitte die Werte in der Datei .env im Projektordner eintragen und den Server neu starten.",
    );
  }
}

function read(name: string): string {
  const v = process.env[name]?.trim() ?? "";
  return PLACEHOLDERS.has(v) ? "" : v;
}

export function supabaseEnv() {
  const env = {
    SUPABASE_URL: read("SUPABASE_URL"),
    SUPABASE_PUBLISHABLE_KEY: read("SUPABASE_PUBLISHABLE_KEY"),
    SUPABASE_SECRET_KEY: read("SUPABASE_SECRET_KEY"),
  };
  const missing = Object.entries(env)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) throw new ConfigError(missing);
  return env;
}

let coreEnv: CoreEnv | null = null;
export function getCoreEnv(): CoreEnv {
  coreEnv ??= readCoreEnv((k) => process.env[k]);
  return coreEnv;
}

export function integrationStatus() {
  const get = (k: string) => process.env[k];
  return (Object.keys(INTEGRATION_ENV) as (keyof typeof INTEGRATION_ENV)[]).reduce(
    (acc, p) => {
      acc[p] = { configured: missingEnv(p, get).length === 0, missing: missingEnv(p, get), optional: INTEGRATION_ENV[p].optional };
      return acc;
    },
    {} as Record<keyof typeof INTEGRATION_ENV, { configured: boolean; missing: string[]; optional: string[] }>,
  );
}

export const isProduction = process.env.NODE_ENV === "production";
