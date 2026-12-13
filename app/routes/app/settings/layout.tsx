import { Outlet } from "react-router";

import { PageHeader } from "~/components/ui/display";
import { Tabs } from "~/components/ui/interactive";

export default function SettingsLayout() {
  return (
    <>
      <PageHeader title="Einstellungen" />
      <Tabs
        tabs={[
          { to: "/einstellungen", label: "Profil" },
          { to: "/einstellungen/wartung", label: "Wartung & Automatik" },
          { to: "/einstellungen/benachrichtigungen", label: "Benachrichtigungen" },
          { to: "/einstellungen/arbeitszeiten", label: "Arbeitszeiten" },
          { to: "/einstellungen/integrationen", label: "Integrationen" },
          { to: "/einstellungen/datenschutz", label: "Datenschutz" },
        ]}
      />
      <Outlet />
    </>
  );
}
