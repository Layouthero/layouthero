import * as React from "react";
import { createPortal, flushSync } from "react-dom";
import { clsx } from "clsx";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { useI18n } from "../i18n/index.ts";
import { Menu } from "./Menu.tsx";
import { SidebarSectionsContext, StageStripContext } from "./shellSlots.ts";
import { useMediaQuery } from "./useMediaQuery.ts";

export interface StageNavItem {
  /** Id of the heading (or any element) the item leads to. Its card (nearest section or article) scrolls into view and the heading takes focus. */
  targetId: string;
  label: string;
  /** The word for a phone, a part of `label`: there the whole menu is one line. */
  short?: string;
  icon?: LucideIcon;
  /** The part of the page the target is in, when the page shows one part at a time (see StageView). */
  view?: string;
  /** Why there is nothing to go to. The item keeps its place in the menu, does nothing and says this. */
  off?: string | undefined;
  /** Where the place leads while its own part is not on the page yet: it then works like the others and says nothing. */
  at?: string | undefined;
  /** The same reason said of several: where neighbours share `off`, this stands once under them instead of under each. */
  offGroup?: string | undefined;
}

const StageViewContext = React.createContext<string | undefined>(undefined);
const SHOW_VIEW = "lh-stage-view";

/**
 * One part of a page that shows one part at a time. The others stay in the document, so what a person typed or
 * chose in them is kept; `goToSection` opens the part its target is in.
 */
export function StageView({ name, className, children }: { name: string; className?: string; children: React.ReactNode }) {
  const shown = React.useContext(StageViewContext);
  return (
    <div className={className} data-stage-view={name} hidden={shown !== undefined && shown !== name}>
      {children}
    </div>
  );
}

/** Brings the card of a heading into view and gives the heading the focus. False when it is not on the page. */
export function goToSection(targetId: string): boolean {
  const target = window.document.getElementById(targetId);
  if (!target) return false;
  const view = target.closest<HTMLElement>("[data-stage-view]");
  if (view?.hidden) view.dispatchEvent(new CustomEvent(SHOW_VIEW, { bubbles: true, detail: view.dataset.stageView }));
  // A closed part opens first: a person who comes from the menu wants to see it.
  for (let part = target.closest("details"); part; part = part.parentElement?.closest("details") ?? null) part.open = true;
  const section = target.closest<HTMLElement>("section, article") ?? target;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  // The first card of a part: the title of the page stays above it.
  const top = view && view.querySelector("section, article") === section ? window.document.getElementById("main") : null;
  if (top) top.scrollTo?.({ top: 0, behavior: reduce ? "auto" : "smooth" });
  else section.scrollIntoView?.({ block: "start", behavior: reduce ? "auto" : "smooth" });
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
  return true;
}

export interface StageLayoutProps {
  /** Route class suffix, e.g. "review" gives `lh-stage lh-review`. */
  name: string;
  title: string;
  subtitle?: React.ReactNode;
  /** Title-bar actions on the end side. */
  actions?: React.ReactNode;
  /** Section sub-navigation. Rendered only with two or more items: one link would navigate nowhere. */
  nav?: StageNavItem[];
  stageLabel?: string;
  /** Told when another part is shown, on a page whose items have a `view`. */
  onViewChange?: (view: string) => void;
  children: React.ReactNode;
}

/** The app sidebar is on screen; at 1024 px and below it is a drawer. */
const SIDEBAR_QUERY = "(min-width: 1025px)";
const PHONE_QUERY = "(max-width: 520px)";

/**
 * Forma stage frame: title bar (h1 28px, sub line, actions) and a sub-navigation that jumps to the
 * sections of the same route. It sits in the app sidebar, or above the content where the sidebar is
 * a drawer. Without `view` on its items every section stays on the page, so nothing is hidden from keyboard,
 * find-in-page or assistive technology; with it the menu shows one part at a time.
 */
export function StageLayout({ name, title, subtitle, actions, nav, stageLabel, onViewChange, children }: StageLayoutProps) {
  const { t } = useI18n();
  const strip = React.useContext(StageStripContext);
  const navRef = React.useRef<HTMLElement>(null);
  const sidebar = React.useContext(SidebarSectionsContext).desktop;
  const inSidebar = useMediaQuery(SIDEBAR_QUERY, false) && sidebar !== null;
  const phone = useMediaQuery(PHONE_QUERY, false);
  const items = nav ?? [];
  const showNav = items.length >= 2;
  const [active, setActive] = React.useState<string | null>(items[0]?.targetId ?? null);
  const key = items.map((item) => `${item.targetId}${item.off ? "!" : ""}`).join("|");
  const reasonId = React.useId();
  // Where the reason has no room beside the name, a press on the item shows it under the menu.
  const [asked, setAsked] = React.useState<string | null>(null);
  const [view, setView] = React.useState(items[0]?.view);
  const rootRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const root = rootRef.current;
    const show = (event: Event) => {
      const next = (event as CustomEvent<string>).detail;
      // At once: whoever asked moves the focus into the part in the same step.
      flushSync(() => setView(next));
      setActive(items.find((item) => item.view === next)?.targetId ?? null);
      onViewChange?.(next);
    };
    root?.addEventListener(SHOW_VIEW, show);
    return () => root?.removeEventListener(SHOW_VIEW, show);
    // `items` is derived from `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, onViewChange]);

  const sectionOf = React.useCallback((targetId: string): HTMLElement | null => {
    const target = window.document.getElementById(targetId);
    if (!target) return null;
    return target.closest<HTMLElement>("section, article") ?? target;
  }, []);

  // A chosen item stays marked until the person scrolls: a short last section cannot come up to the top.
  const chosen = React.useRef(false);

  // The marked item is the last section whose top is above the middle of the view; at the end of the page it is the last one.
  React.useEffect(() => {
    if (!showNav) return;
    const root = window.document.getElementById("main");
    if (!root) return;
    let frame = 0;
    const mark = () => {
      frame = 0;
      // Nothing is measured where nothing is laid out (jsdom, a hidden tab).
      if (chosen.current || root.clientHeight === 0) return;
      const line = root.getBoundingClientRect().top + root.clientHeight * 0.45;
      const here = items.filter((item) => item.view === view && !item.off);
      let current = here[0]?.targetId ?? null;
      let last = Number.NEGATIVE_INFINITY;
      for (const item of here) {
        const top = sectionOf(item.targetId)?.getBoundingClientRect().top;
        if (top !== undefined && top <= line && top >= last) [current, last] = [item.targetId, top];
      }
      if (root.scrollTop > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 2) current = here.at(-1)?.targetId ?? current;
      setActive(current);
    };
    const later = () => {
      if (frame === 0) frame = requestAnimationFrame(mark);
    };
    const free = () => {
      chosen.current = false;
    };
    const hands = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    root.addEventListener("scroll", later, { passive: true });
    for (const name of hands) window.addEventListener(name, free, { passive: true });
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      root.removeEventListener("scroll", later);
      for (const name of hands) window.removeEventListener(name, free);
    };
    // `items` is derived from `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, showNav, sectionOf, view]);

  const jump = (targetId: string) => {
    setAsked(null);
    chosen.current = true;
    if (goToSection(targetId)) setActive(targetId);
  };

  // An address can name a part ("…/deliver#deliver-export-areas-heading"). The part can come later than the page, so
  // every render looks for it until it is there; after a jump the address has done its work.
  const named = React.useRef(window.location.hash.slice(1));
  React.useEffect(() => {
    if (!named.current || !(nav ?? []).some((item) => item.targetId === named.current)) return undefined;
    // After this step: the jump shows another part, and React cannot draw it while it runs effects.
    const timer = window.setTimeout(() => {
      if (goToSection(named.current)) {
        chosen.current = true;
        setActive(named.current);
        named.current = "";
      }
    }, 0);
    return () => window.clearTimeout(timer);
  });

  const onNavKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    // The list at the end of the row has keys of its own.
    if (event.defaultPrevented || (event.target as Element).closest("[role=menu]")) return;
    const keys = ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(event.key)) return;
    const buttons = Array.from(navRef.current?.querySelectorAll<HTMLButtonElement>("li:not([data-rest]) button") ?? []);
    const index = buttons.indexOf(window.document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (forward ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  // The parts of a page can come later than the page: until one is reached, the first is the current one.
  const there = items.filter((item) => !item.off);
  const current = there.some((item) => item.targetId === active) ? active : there[0]?.targetId;
  const reason = inSidebar ? undefined : items.find((item) => item.targetId === asked)?.off;
  const listRef = React.useRef<HTMLUListElement>(null);
  // One row on every stage. On a phone the names that have no room in it wait in a list at its end.
  const [inRow, setInRow] = React.useState<number | null>(null);
  const rest = inRow === null ? [] : items.slice(inRow);
  const openRest = rest.find((item) => item.targetId === current);
  const nameOf = (item: StageNavItem) => (phone && item.short ? item.short : item.label);
  const at = items.findIndex((item) => item.targetId === current);
  const hereName = at < 0 ? "" : nameOf(items[at]!);
  React.useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !phone) {
      setInRow(null);
      return undefined;
    }
    const arrange = () => {
      const parts = [...list.children] as HTMLElement[];
      const more = parts.at(-1)!;
      const names = parts.slice(0, -1);
      // Measured as they are by themselves: nothing hidden, nothing stretched.
      list.dataset.measured = "true";
      const widths = names.map((name) => name.getBoundingClientRect().width);
      // The button of the list is named after the open part when that part is in the list. Both widths are
      // measured whatever it says now, so the answer never depends on the answer before it.
      const button = more.querySelector<HTMLElement>(".lh-subnav-item")!;
      const text = button.querySelector("span")!.firstChild as Text;
      const [said, marked] = [text.data, button.classList.contains("lh-subnav-item--here")];
      const widthAs = (name: string, here: boolean) => {
        text.data = name;
        button.classList.toggle("lh-subnav-item--here", here);
        return more.getBoundingClientRect().width;
      };
      const [plain, here] = [widthAs(t("stage.more"), false), widthAs(hereName, true)];
      widthAs(said, marked);
      delete list.dataset.measured;
      // The padding of the row, and what the marked name takes more than when it was measured.
      const room = list.clientWidth - 16;
      const all = widths.reduce((sum, width) => sum + width, 0);
      if (all <= room) return setInRow(null);
      const fit = (taken: number) => {
        let count = 0;
        while (count < widths.length && taken + widths[count]! <= room) taken += widths[count++]!;
        return Math.max(1, count);
      };
      const count = fit(plain);
      // The open part stays in the list even when its name would leave room for it in the row.
      setInRow(at < count ? count : Math.min(at, fit(here)));
    };
    arrange();
    // The names get their real width when the font is there.
    let mounted = true;
    void window.document.fonts?.ready.then(() => mounted && arrange());
    window.addEventListener("resize", arrange);
    return () => {
      mounted = false;
      window.removeEventListener("resize", arrange);
    };
  }, [phone, key, t, at, hereName]);
  const subnav = (
    <nav
      ref={navRef}
      className="lh-subnav"
      aria-label={t("stage.subnavAria", { stage: stageLabel ?? title })}
      data-testid="stage-subnav"
      onKeyDown={onNavKeyDown}
    >
      <ul ref={listRef}>
        {items.map(({ icon: Icon, ...item }, index) => {
          const grouped = Boolean(item.off && item.offGroup) && (items[index - 1]?.off === item.off || items[index + 1]?.off === item.off);
          return (
          <li key={item.targetId} data-rest={(inRow !== null && index >= inRow) || undefined}>
            <button
              type="button"
              className="lh-subnav-item"
              title={item.off ?? (phone && item.short ? item.label : undefined)}
              aria-current={current === item.targetId ? "location" : undefined}
              aria-disabled={item.off ? true : undefined}
              aria-describedby={item.off ? `${reasonId}-${item.targetId}` : undefined}
              data-target={item.targetId}
              onClick={() => (item.off ? setAsked(item.targetId) : jump(item.at ?? item.targetId))}
            >
              {Icon ? <Icon size={16} aria-hidden="true" /> : null}
              <span>{nameOf(item)}</span>
              {item.off ? <span id={`${reasonId}-${item.targetId}`} className={clsx("lh-subnav-why", grouped && "lh-subnav-why--each")} aria-hidden="true">{item.off}</span> : null}
            </button>
            {grouped && items[index + 1]?.off !== item.off ? <span className="lh-subnav-why lh-subnav-why--group" aria-hidden="true">{item.offGroup}</span> : null}
          </li>
          );
        })}
        {phone ? (
          <li className="lh-subnav-more" data-rest={rest.length === 0 || undefined}>
            <Menu
              label={t("stage.more")}
              triggerLabel={openRest ? t("stage.moreAt", { part: nameOf(openRest) }) : t("stage.more")}
              triggerTestId="stage-subnav-more"
              triggerClassName={clsx("lh-subnav-item", openRest && "lh-subnav-item--here")}
              triggerContent={<><span>{openRest ? nameOf(openRest) : t("stage.more")}</span><ChevronDown size={14} aria-hidden="true" /></>}
              items={rest.map((item) => ({ id: item.targetId, testId: `stage-part-${item.targetId}`, label: item.off ? `${item.label} · ${item.off}` : item.label, disabled: Boolean(item.off), onSelect: () => jump(item.at ?? item.targetId) }))}
            />
          </li>
        ) : null}
      </ul>
      {inSidebar ? null : <p className="lh-subnav-asked" role="status">{reason}</p>}
    </nav>
  );

  return (
    <div ref={rootRef} className={clsx("lh-route", "lh-stage", `lh-${name}`)} data-testid={`stage-${name}`}>
      {showNav && inSidebar ? createPortal(subnav, sidebar) : null}
      <div className="lh-titlebar">
        <div className="lh-titlebar-text">
          <h1>{title}</h1>
          {subtitle ? <p className="lh-subtitle">{subtitle}</p> : null}
        </div>
        {actions ? <div className="lh-titlebar-actions">{actions}</div> : null}
      </div>
      {strip}
      <div className={clsx("lh-stage-body", showNav && !inSidebar && "lh-stage-body--nav")}>
        {showNav && !inSidebar ? subnav : null}
        <div className="lh-stage-content"><StageViewContext.Provider value={view}>{children}</StageViewContext.Provider></div>
      </div>
    </div>
  );
}
