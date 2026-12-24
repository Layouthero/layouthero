// The two pages about the app in the menu of the pages outside a project: in the left bar and, on a phone, in the drawer.
import * as React from "react";
import { createPortal } from "react-dom";
import { BookOpen, Info } from "lucide-react";
import { NavLink } from "react-router-dom";
import { useI18n } from "../i18n/index.ts";
import { SidebarSectionsContext } from "./shellSlots.ts";

/** A place in the menu just before "Ustawienia", so the pages of the settings stay under their own entry. */
function useMenuPlace(slot: HTMLElement | null): HTMLElement | null {
  const [place, setPlace] = React.useState<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    const settings = slot?.closest("nav")?.querySelector(':scope > a[href="/settings/preferences"]');
    if (!settings) return;
    const host = document.createElement("div");
    host.className = "lh-info-pages";
    settings.before(host);
    setPlace(host);
    return () => {
      host.remove();
      setPlace(null);
    };
  }, [slot]);
  return place;
}

export function InfoNav(): React.ReactElement {
  const { t } = useI18n();
  const slots = React.useContext(SidebarSectionsContext);
  const places = [useMenuPlace(slots.desktop), useMenuPlace(slots.drawer)];
  const links = (
    <>
      <NavLink to="/starter-materials" className="lh-sidebar-item">
        <BookOpen size={15} aria-hidden="true" />
        {t("help.starterMaterials")}
      </NavLink>
      <NavLink to="/product" className="lh-sidebar-item">
        <Info size={15} aria-hidden="true" />
        {t("help.productPage")}
      </NavLink>
    </>
  );
  return <>{places.map((place, index) => (place ? createPortal(links, place, String(index)) : null))}</>;
}
