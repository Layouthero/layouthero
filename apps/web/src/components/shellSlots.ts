import * as React from "react";

/** Element inside the status bar that a route may fill with its own save status (see StatusBarPortal). */
export const StatusBarSlotContext = React.createContext<HTMLElement | null>(null);

/**
 * Where the shell docks non-blocking notices: a corner overlay on wide screens, a row above the
 * status bar at <= 640px so a notice never covers page controls. Missing outside the Shell.
 */
export const NoticeDockContext = React.createContext<HTMLElement | null>(null);

/**
 * Where the project list puts its sidebar sections (Ostatnie, Ulubione, Foldery): the desktop
 * sidebar and the mobile drawer each own one slot. A slot is null while its container is not
 * mounted (the drawer only exists when open). Missing outside the Shell.
 */
export interface SidebarSectionsSlots {
  desktop: HTMLElement | null;
  drawer: HTMLElement | null;
  /** Opens the drawer, for a page that sends to its sections. */
  openDrawer?: () => void;
}
export const SidebarSectionsContext = React.createContext<SidebarSectionsSlots>({ desktop: null, drawer: null });

/**
 * What the shell has to say on a page of a stage (the steps of the first project). A stage draws it under its title, so
 * the title stays where it is on every page. Null where there is nothing, and on pages that are not a StageLayout.
 */
export const StageStripContext = React.createContext<React.ReactNode>(null);

/**
 * Places in the header for the bar of the open view (Design): `lead` after the name of the project (menus), `actions`
 * before the general buttons. Null outside the Shell and on narrow screens, where a view draws its bar itself.
 */
export interface HeaderSlots {
  lead: HTMLElement | null;
  actions: HTMLElement | null;
}
export const HeaderSlotsContext = React.createContext<HeaderSlots>({ lead: null, actions: null });
