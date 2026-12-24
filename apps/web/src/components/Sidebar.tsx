import { ChevronLeft, LayoutGrid, Settings, UserRound } from "lucide-react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { addOn } from "../extension/addOn";
import { useI18n } from "../i18n/index.ts";
import { viewHref } from "../projects/LibrarySidebar";
import { ALL_VIEW, parseLayout } from "../projects/projectLibrary";

type SlotRef = (element: HTMLElement | null) => void;

/**
 * Sidebar navigation. `sectionsRef` receives the element between "Wszystkie projekty" and
 * "Ustawienia": the project list portals its sections (Ostatnie, Ulubione, Foldery) there while
 * /projects is shown, so the desktop sidebar and the mobile drawer carry the same sections. In an
 * open project the desktop slot holds the sections of the current stage (StageLayout).
 */
export function ProjectNavigation({ onNavigate, sectionsRef, inProject = false }: { onNavigate?: () => void; sectionsRef?: SlotRef; inProject?: boolean }) {
  const { t } = useI18n();
  const location = useLocation();
  // "Wszystkie projekty" is the current item only while no section (?view=) is selected.
  const allCurrent = location.pathname === "/projects" && !new URLSearchParams(location.search).has("view");
  // The list layout (?layout=rows) is kept while moving within /projects and the wizard.
  const layout = location.pathname.startsWith("/projects")
    ? parseLayout(new URLSearchParams(location.search).get("layout"))
    : "tiles";
  return (
    <nav className="lh-sidebar-nav" aria-label={t("nav.projectNavAria")}>
      <Link
        to={viewHref(ALL_VIEW, layout)}
        onClick={onNavigate}
        className="lh-sidebar-item"
        aria-current={allCurrent ? "page" : undefined}
      >
        {inProject ? <ChevronLeft size={16} aria-hidden="true" /> : <LayoutGrid size={15} aria-hidden="true" />}
        <span className="lh-library-name">{t("nav.allProjects")}</span>
        {/* Filled by the sections of the list, which know how many there are. */}
        {inProject ? null : <span className="lh-library-count" data-all-projects-count="" aria-hidden="true" />}
      </Link>
      {sectionsRef ? <div className="lh-sidebar-sections" ref={sectionsRef} /> : null}
      {/* Connections are the second page of the settings, so the entry stays marked there. */}
      <Link
        to="/settings/preferences"
        onClick={onNavigate}
        className="lh-sidebar-item"
        aria-current={location.pathname.startsWith("/settings/") ? "page" : undefined}
      >
        <Settings size={15} aria-hidden="true" />
        {t("nav.settings")}
      </Link>
      {addOn.page ? (
        <NavLink to={addOn.page.path} onClick={onNavigate} className="lh-sidebar-item">
          <UserRound size={15} aria-hidden="true" />
          {t(addOn.page.label)}
        </NavLink>
      ) : null}
    </nav>
  );
}

export function Sidebar({ sectionsRef, inProject = false }: { sectionsRef?: SlotRef; inProject?: boolean }) {
  const { t } = useI18n();
  return (
    <aside className={inProject ? "lh-sidebar lh-sidebar--project" : "lh-sidebar"} aria-label={t("nav.sidebarAria")}>
      {inProject ? null : <h2 className="lh-sr-only">{t("nav.projectsTitle")}</h2>}
      <ProjectNavigation sectionsRef={sectionsRef} inProject={inProject} />
    </aside>
  );
}
