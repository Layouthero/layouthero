// The two pages of the settings, on both of them: what the app says as "Ustawienia → Połączenia" is one click here.
// On a wide screen they stand in the left bar, under "Ustawienia"; without room for the bar they are a switch beside the title.
import * as React from "react";
import { createPortal } from "react-dom";
import { NavLink, useInRouterContext } from "react-router-dom";
import { SidebarSectionsContext } from "../components/shellSlots.ts";
import { useMediaQuery } from "../components/useMediaQuery.ts";
import { useI18n } from "../i18n/index.ts";

export function SettingsNav(): React.ReactElement | null {
  const { t } = useI18n();
  const wide = useMediaQuery("(min-width: 1025px)", false);
  // The slot of the bar comes before "Ustawienia"; the pages belong after it, at the end of the menu.
  const menu = React.useContext(SidebarSectionsContext).desktop?.closest("nav") ?? null;
  if (!useInRouterContext()) return null;
  const inBar = wide && menu !== null;
  const nav = (
    <nav className={inBar ? "lh-settings-pages" : "lh-segmented lh-settings-nav"} aria-label={t("nav.settings")}>
      <NavLink to="/settings/preferences" className={inBar ? "lh-subnav-item" : undefined}>{t("settings.general")}</NavLink>
      <NavLink to="/settings/connections" className={inBar ? "lh-subnav-item" : undefined}>{t("review.conn.title")}</NavLink>
    </nav>
  );
  return inBar ? createPortal(nav, menu) : nav;
}
