import * as React from "react";
import { Link, matchPath, NavLink, useLocation } from "react-router-dom";
import { Layout, Grid, LayoutDashboard, ClipboardList, CircleHelp, Rocket, Settings, Menu } from "lucide-react";
import { ThemeToggle } from "./ThemeToggle";
import { LocaleSelect } from "../i18n/LocaleSelect.tsx";
import { onePiece, useI18n } from "../i18n/index.ts";
import { designStagePath } from "../lastContext.ts";

const STAGES = [
  { key: "plan", label: "Plan", icon: Layout, route: "plan" },
  { key: "explore", label: "Explore", icon: Grid, route: "explore" },
  { key: "design", label: "Design", icon: LayoutDashboard, route: "design" },
  { key: "review", label: "Review", icon: ClipboardList, route: "review" },
  { key: "deliver", label: "Deliver", icon: Rocket, route: "deliver" },
] as const;

export interface HeaderProps {
  /** `unavailable`: the address names a project that did not open, so it has no stages to go to. */
  project: { id?: string; name: string; branch: string; unavailable?: boolean };
  theme: "light" | "dark";
  onThemeToggle: () => void;
  onProjectChange?: (projectId: string) => void;
  onOpenSidebar?: () => void;
  mobileMenuRef?: React.RefObject<HTMLButtonElement | null>;
  drawerId?: string;
  isSidebarOpen?: boolean;
  onOpenHelp?: () => void;
  helpButtonRef?: React.RefObject<HTMLButtonElement | null>;
  isHelpOpen?: boolean;
  /** Elements for the bar of the open view, see HeaderSlotsContext. */
  leadRef?: (element: HTMLElement | null) => void;
  actionsRef?: (element: HTMLElement | null) => void;
}

export const Header: React.FC<HeaderProps> = ({
  project,
  theme,
  onThemeToggle,
  onOpenSidebar,
  mobileMenuRef,
  drawerId,
  isSidebarOpen = false,
  onOpenHelp,
  helpButtonRef,
  isHelpOpen = false,
  leadRef,
  actionsRef,
}) => {
  const location = useLocation();
  const { t, dir } = useI18n();
  // The address says which stage is open. The link of Design leads to the page remembered last, so a
  // NavLink, which compares its own address, would not be marked while Design is open on another page.
  const openStage = matchPath("/p/:projectId/:stage/*", location.pathname)?.params.stage;
  // Settings, help pages and the project list belong to no project: no name and no stage links there.
  const inProject = matchPath("/p/:projectId/*", location.pathname) !== null && !project.unavailable;

  return (
    <header className="lh-header" dir={dir} aria-label={t("nav.topAria")}>
      <div className="lh-header-brand">
        <NavLink to="/projects" className="lh-brand" aria-label={t("nav.homeAria")}>
          <bdi>LayoutHero<span style={{ color: "var(--accent)" }}>.</span></bdi>
        </NavLink>
        {inProject && project.name !== "" && (
          <span className="lh-header-project" title={onePiece(project.name)}>{onePiece(project.name)}</span>
        )}
        {leadRef ? <div className="lh-header-slot" ref={leadRef} /> : null}
      </div>

      {inProject && (
        <nav className="lh-stages" dir={dir} aria-label={t("nav.stagesAria")} data-nav-direction={dir}>
          {STAGES.map((stage) => {
            const isActive = openStage === stage.route;
            return (
              <Link
                key={stage.key}
                to={stage.key === "design"
                  ? designStagePath(project.id ?? project.name)
                  : `/p/${encodeURIComponent(project.id ?? project.name)}/${stage.route}`}
                className={`lh-stage-button ${isActive ? "lh-stage-button--active" : ""}`}
                aria-current={isActive ? "page" : undefined}
                aria-label={stage.label}
                data-stage={stage.key}
              >
                <stage.icon size={16} aria-hidden="true" />
                <span className="lh-stage-label">{stage.label}</span>
              </Link>
            );
          })}
        </nav>
      )}

      <div className="lh-header-actions">
        {actionsRef ? <div className="lh-header-slot" ref={actionsRef} /> : null}
        {/* Inside a project the language is in Settings: the bar there belongs to the work. */}
        {inProject ? null : <LocaleSelect />}
        <ThemeToggle theme={theme} onToggle={onThemeToggle} />
        <NavLink to="/settings/preferences" className="lh-icon-btn lh-header-settings" aria-label={t("nav.settings")}>
          <Settings size={18} aria-hidden="true" />
        </NavLink>
        <button
          ref={mobileMenuRef}
          className="lh-icon-btn lh-mobile-menu"
          onClick={onOpenSidebar}
          aria-label={t("nav.openMenuAria")}
          aria-expanded={isSidebarOpen}
          aria-controls={drawerId}
        >
          <Menu size={18} aria-hidden="true" />
        </button>
        {onOpenHelp && (
          <button
            ref={helpButtonRef}
            className="lh-icon-btn lh-help-button"
            onClick={onOpenHelp}
            aria-label={t("nav.helpAria")}
            aria-haspopup="dialog"
            aria-expanded={isHelpOpen}
            aria-controls="help-drawer"
          >
            <span className="lh-sr-only">{t("nav.helpLabel")}</span>
            <CircleHelp size={18} aria-hidden="true" />
          </button>
        )}
      </div>
    </header>
  );
};
