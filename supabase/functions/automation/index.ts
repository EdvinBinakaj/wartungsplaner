// Edge Function: automatische Wartungsplanung, Erinnerungen, Wiederholungen,
// Google-Abgleich. Wird per pg_cron aufgerufen (siehe Migration *_cron.sql).
// Schutz: Aufruf nur mit dem Cron-Geheimnis (Header x-cron-secret).
import { createClient } from "@supabase/supabase-js";

import { runAutomationForAll } from "../_shared/automation.ts";
import { readCoreEnv } from "../_shared/config.ts";

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || req.headers.get("x-cron-secret") !== secret) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
  }
  // Kundenlinks müssen mit demselben Geheimnis wie in der App signiert werden.
  if (!Deno.env.get("LINK_SECRET")) {
    return new Response(
      JSON.stringify({ error: "LINK_SECRET fehlt. Bitte denselben Wert wie in der .env der App als Supabase-Secret setzen." }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const env = readCoreEnv((k) => Deno.env.get(k));

  const started = Date.now();
  const results = await runAutomationForAll({ admin, env });
  return new Response(
    JSON.stringify({
      ok: true,
      ms: Date.now() - started,
      users: results.length,
      created: results.reduce((n, r) => n + r.appointments_created, 0),
      needs_manual: results.reduce((n, r) => n + r.needs_manual, 0),
      errors: results.flatMap((r) => r.errors),
    }),
    { headers: { "Content-Type": "application/json" } },
  );
});
