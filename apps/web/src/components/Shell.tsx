import * as React from "react";
import { matchPath, Outlet, useLocation } from "react-router-dom";
import { Header } from "./Header";
import { ProjectNavigation, Sidebar } from "./Sidebar";
import { Drawer } from "./Drawer";
import { StatusBar } from "./StatusBar";
import { HeaderSlotsContext, NoticeDockContext, SidebarSectionsContext, StatusBarSlotContext } from "./shellSlots";
import { focusCanvas, moveToNextRegion } from "./regions.ts";
import { useI18n } from "../i18n/index.ts";

interface ShellProps {
  project: { id?: string; name: string; branch: string; unavailable?: boolean };
  theme: "light" | "dark";
  onThemeToggle: () => void;
  onProjectChange?: (projectId: string) => void;
  onOpenHelp?: () => void;
  helpButtonRef?: React.RefObject<HTMLButtonElement | null>;
  isHelpOpen?: boolean;
  /** Rendered first inside the shell, so banners and notices can use the shell contexts (status bar, notice dock, open project). */
  notices?: React.ReactNode;
  children?: React.ReactNode;
}

export const Shell: React.FC<ShellProps> = ({
  project,
  theme,
  onThemeToggle,
  onProjectChange = () => {},
  onOpenHelp,
  helpButtonRef,
  isHelpOpen = false,
  notices,
  children,
}) => {
  const { t, dir } = useI18n();
  const location = useLocation();
  const projectId = matchPath("/p/:projectId/*", location.pathname)?.params.projectId;
  const activeProject = projectId ? { ...project, id: projectId } : project;
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const [statusSlot, setStatusSlot] = React.useState<HTMLElement | null>(null);
  const [noticeDock, setNoticeDock] = React.useState<HTMLElement | null>(null);
  // The strip above the status bar takes room from the page; the messages, which float, stand above it too.
  React.useLayoutEffect(() => {
    if (!noticeDock) return undefined;
    const root = document.documentElement;
    const publish = () => root.style.setProperty("--notice-room", `${noticeDock.offsetHeight}px`);
    publish();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(noticeDock);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--notice-room");
    };
  }, [noticeDock]);
  const [desktopSections, setDesktopSections] = React.useState<HTMLElement | null>(null);
  const [drawerSections, setDrawerSections] = React.useState<HTMLElement | null>(null);
  const sidebarSections = React.useMemo(
    () => ({ desktop: desktopSections, drawer: drawerSections, openDrawer: () => setSidebarOpen(true) }),
    [desktopSections, drawerSections],
  );
  const [headerLead, setHeaderLead] = React.useState<HTMLElement | null>(null);
  const [headerActions, setHeaderActions] = React.useState<HTMLElement | null>(null);
  const headerSlots = React.useMemo(() => ({ lead: headerLead, actions: headerActions }), [headerLead, headerActions]);
  const onDesign = matchPath("/p/:projectId/design/*", location.pathname) !== null;
  React.useEffect(() => {
    window.addEventListener("keydown", moveToNextRegion);
    return () => window.removeEventListener("keydown", moveToNextRegion);
  }, []);
  const mobileMenuRef = React.useRef<HTMLButtonElement>(null);
  const drawerId = "mobile-drawer";
  const closeSidebar = React.useCallback(() => setSidebarOpen(false), []);
  // Choosing a section in the drawer (?view=) navigates without a path change: close it like any other item.
  React.useEffect(() => setSidebarOpen(false), [location.pathname, location.search]);

  return (
    <StatusBarSlotContext.Provider value={statusSlot}>
    <NoticeDockContext.Provider value={noticeDock}>
    <SidebarSectionsContext.Provider value={sidebarSections}>
    <HeaderSlotsContext.Provider value={headerSlots}>
    <div className="lh-shell" dir={dir}>
      {/* First in the page, before notices and the tutorial: the canvas is two keys away from any start. */}
      {onDesign ? (
        <a
          href="#main"
          className="lh-skip-link" tabIndex={0}
          onClick={(event) => {
            if (focusCanvas()) event.preventDefault();
          }}
        >
          {t("nav.skipToCanvas")}
        </a>
      ) : null}
      <a href="#main" className="lh-skip-link" tabIndex={0}>
        {t("nav.skipToMain")}
      </a>
      {notices}
      <Header
        project={activeProject}
        theme={theme}
        onThemeToggle={onThemeToggle}
        onProjectChange={onProjectChange}
        onOpenSidebar={() => setSidebarOpen(true)}
        mobileMenuRef={mobileMenuRef}
        drawerId={drawerId}
        isSidebarOpen={sidebarOpen}
        onOpenHelp={onOpenHelp}
        helpButtonRef={helpButtonRef}
        isHelpOpen={isHelpOpen}
        leadRef={setHeaderLead}
        actionsRef={setHeaderActions}
      />
      <div className="lh-body">
        <Sidebar sectionsRef={setDesktopSections} inProject={projectId !== undefined} />
        <main className="lh-main" id="main" tabIndex={-1} data-testid="shell-main">
          {children ?? <Outlet context={{ project: activeProject }} />}
        </main>
      </div>
      <div className="lh-notice-dock" ref={setNoticeDock} />
      <StatusBar slotRef={setStatusSlot} />
      <Drawer
        isOpen={sidebarOpen}
        onClose={closeSidebar}
        title={t("nav.projectsTitle")}
        triggerRef={mobileMenuRef}
        drawerId={drawerId}
      >
        <ProjectNavigation onNavigate={closeSidebar} sectionsRef={setDrawerSections} />
      </Drawer>
    </div>
    </HeaderSlotsContext.Provider>
    </SidebarSectionsContext.Provider>
    </NoticeDockContext.Provider>
    </StatusBarSlotContext.Provider>
  );
};
