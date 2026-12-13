import { AlertTriangle } from "lucide-react";
import {
  data,
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";

import type { Route } from "./+types/root";
import "./app.css";
import { supabaseMiddleware } from "./lib/auth.server";
import { ConfigError } from "./lib/env.server";
import { getFlash } from "./lib/flash.server";
import { Toast } from "./components/ui/interactive";

export const middleware: Route.MiddlewareFunction[] = [
  async (args, next) => {
    try {
      return await supabaseMiddleware(args, next);
    } catch (e) {
      if (e instanceof ConfigError) {
        throw data({ configMissing: e.missing }, { status: 500, statusText: "Konfiguration fehlt" });
      }
      throw e;
    }
  },
];

export async function loader({ request }: Route.LoaderArgs) {
  const { flash, cookie } = await getFlash(request);
  return data({ flash }, cookie ? { headers: { "Set-Cookie": cookie } } : undefined);
}

export const links: Route.LinksFunction = () => [
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap",
  },
];

export function meta() {
  return [{ title: "Wartungsmanager" }, { name: "theme-color", content: "#ffffff" }];
}

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App({ loaderData }: Route.ComponentProps) {
  return (
    <>
      <Outlet />
      <Toast flash={loaderData.flash} />
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Ein Fehler ist aufgetreten";
  let details = "Bitte versuchen Sie es erneut. Wenn der Fehler bestehen bleibt, prüfen Sie die Fehlerübersicht.";
  let missing: string[] | null = null;
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    if (error.data?.configMissing) {
      title = "Konfiguration unvollständig";
      missing = error.data.configMissing;
      details = "Folgende Umgebungsvariablen fehlen oder enthalten noch Platzhalter:";
    } else if (error.status === 404) {
      title = "Seite nicht gefunden";
      details = typeof error.data === "string" ? error.data : "Die angeforderte Seite existiert nicht.";
    } else if (error.status === 403) {
      title = "Kein Zugriff";
      details = "Sie haben keine Berechtigung für diesen Inhalt.";
    } else {
      details = typeof error.data === "string" ? error.data : error.statusText || details;
    }
  } else if (import.meta.env.DEV && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <main className="grid min-h-screen place-items-center bg-gray-50 p-6">
      <div className="w-full max-w-lg rounded-xl border border-gray-200 bg-white p-8 shadow-sm">
        <div className="grid size-11 place-items-center rounded-full bg-red-50">
          <AlertTriangle className="size-5 text-red-600" />
        </div>
        <h1 className="mt-4 text-xl font-semibold text-gray-900">{title}</h1>
        <p className="mt-2 text-sm text-gray-600">{details}</p>
        {missing && (
          <>
            <ul className="mt-3 space-y-1 font-mono text-sm text-gray-800">
              {missing.map((m) => (
                <li key={m}>• {m}</li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-gray-600">
              Tragen Sie die Werte in die Datei <code className="rounded bg-gray-100 px-1">.env</code> ein und starten
              Sie den Server neu.
            </p>
          </>
        )}
        {stack && (
          <pre className="mt-4 max-h-64 overflow-auto rounded-lg bg-gray-50 p-3 text-xs text-gray-700">{stack}</pre>
        )}
        {!missing && (
          <Link to="/" className="mt-6 inline-flex text-sm font-medium text-blue-600 hover:underline">
            Zum Dashboard
          </Link>
        )}
      </div>
    </main>
  );
}
