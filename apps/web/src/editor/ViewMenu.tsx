import * as React from "react";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";

/** Where the switches of the canvas itself are (CanvasViewport draws them; they keep their own state). */
const CANVAS_OPTIONS = ".lh-canvas-toolbar";

/** The buttons of the open menu from top to bottom: the switches of the canvas, then those of the window. */
function menuButtons(root: HTMLElement | null, panel: HTMLElement | null): HTMLElement[] {
  return [root?.querySelector(CANVAS_OPTIONS), panel]
    .flatMap((part) => [...(part?.querySelectorAll<HTMLElement>("button, summary") ?? [])])
    .filter((item) => !(item instanceof HTMLButtonElement && item.disabled) && item.getClientRects().length > 0);
}

export interface ViewMenu {
  open: boolean;
  /** Opens the menu from another button, which gets the focus back: on a phone it is an entry of the menu of the bar. */
  show: () => void;
  trigger: React.ReactNode;
  panel: React.ReactNode;
}

/**
 * The View menu of the Design bar. It shows two groups as one surface: the options of the canvas, which stay where
 * CanvasViewport draws them and are only shown while the menu is open, and `children` (panels, artwork theme, hints).
 * `routeRef` is the element that holds both. Arrows, Home and End move, Escape gives the focus back to the trigger.
 */
export function useViewMenu(routeRef: React.RefObject<HTMLElement | null>, children: React.ReactNode): ViewMenu {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const opener = React.useRef<HTMLElement | null>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const panelId = React.useId();
  const close = React.useCallback((focus: boolean) => {
    setOpen(false);
    if (focus) (trigger.current ?? opener.current)?.focus();
  }, []);
  const show = React.useCallback(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  }, []);

  React.useLayoutEffect(() => {
    const route = routeRef.current;
    const area = route?.querySelector<HTMLElement>(".lh-design-canvas");
    if (!open || !route || !area) return undefined;
    const options = area.querySelector<HTMLElement>(CANVAS_OPTIONS);
    const place = () => {
      const box = area.getBoundingClientRect();
      const width = panel.current?.offsetWidth ?? 0;
      const left = ((trigger.current ?? opener.current)?.getBoundingClientRect().left ?? box.left) - box.left;
      area.style.setProperty("--view-menu-x", `${Math.round(Math.max(8, Math.min(left, box.width - width - 8)))}px`);
      area.style.setProperty("--view-menu-split", `${options?.offsetHeight ?? 0}px`);
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(area);
    if (options) observer?.observe(options);
    menuButtons(area, panel.current)[0]?.focus({ preventScroll: true });

    const inside = (target: EventTarget | null) =>
      target instanceof Node && (options?.contains(target) || panel.current?.contains(target) || trigger.current?.contains(target));
    const onPointerDown = (event: PointerEvent) => {
      if (!inside(event.target)) close(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!inside(event.target)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        return close(true);
      }
      const list = menuButtons(area, panel.current);
      const at = list.indexOf(event.target as HTMLElement);
      const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[event.key];
      if (next === undefined || list.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      list[(next + list.length) % list.length]!.focus();
    };
    // `relatedTarget` is null when the window loses the focus: the menu stays then.
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget && inside(event.target) && !inside(event.relatedTarget)) close(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      observer?.disconnect();
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, [open, routeRef, close]);

  return {
    open,
    show,
    trigger: (
      <Button
        ref={trigger}
        variant="ghost"
        size="compact"
        className="lh-bar-menu"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {t("design.menu.view")}
        <ChevronDown size={13} aria-hidden="true" />
      </Button>
    ),
    panel: open ? (
      <div ref={panel} id={panelId} className="lh-view-menu" role="group" aria-label={t("design.menu.view")}>
        {children}
      </div>
    ) : null,
  };
}

/** One switch of the View menu: the mark and `aria-pressed` say whether it is on. */
export const ViewSwitch: React.FC<{ on?: boolean; label?: string; shortcut?: string | null; disabled?: boolean; onClick: () => void; children: React.ReactNode }> = ({
  on,
  label,
  shortcut,
  disabled,
  onClick,
  children,
}) => (
  // aria-disabled, not disabled: the focus must stay on the button that was just used.
  <button type="button" className="lh-view-switch" aria-pressed={on} aria-label={label} aria-disabled={disabled} onClick={onClick}>
    <span className="lh-view-mark" aria-hidden="true">{on ? <Check size={14} /> : null}</span>
    <span>{children}</span>
    {shortcut ? <kbd className="lh-keycap" aria-hidden="true">{shortcut}</kbd> : null}
  </button>
);
