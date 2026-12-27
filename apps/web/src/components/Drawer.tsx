import * as React from "react";
import { X } from "lucide-react";
import { useI18n } from "../i18n/index.ts";
import { keepTab, tabStops } from "./tabStops.ts";

export interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  triggerRef?: React.RefObject<HTMLElement | null>;
  drawerId?: string;
  /** On a phone: from the bottom up to the middle of the screen, so that what it changes stays in sight above it. */
  sheet?: boolean;
}

export const Drawer: React.FC<DrawerProps> = ({
  isOpen,
  onClose,
  title,
  children,
  triggerRef,
  drawerId = "mobile-drawer",
  sheet = false,
}) => {
  const { t } = useI18n();
  const drawerRef = React.useRef<HTMLDivElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  // Callers pass a fresh onClose on every render. Keep the latest in a ref so the focus
  // management effect below runs only when the drawer opens/closes, not on every parent
  // render (which moved focus to the trigger and back and swallowed keystrokes/edits).
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;
  React.useEffect(() => {
    const drawer = drawerRef.current;
    if (!isOpen || !drawer) return;

    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const frame = requestAnimationFrame(() => {
      const preferred = contentRef.current?.querySelector<HTMLElement>("[data-autofocus]");
      const firstInContent = preferred ?? (contentRef.current && tabStops(contentRef.current)[0]);
      (firstInContent || tabStops(drawer)[0] || drawer).focus({ preventScroll: true });
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      // A window that stands over the panel has its own keys. The panel listens first, so it has to
      // step back: Escape closed both, and what was typed in the window was lost with the panel.
      if (event.defaultPrevented || document.querySelector(".lh-modal-overlay")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      keepTab(event, drawer);
    };

    document.addEventListener("keydown", handleKeyDown);
    document.body.style.overflow = "hidden";

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      const trigger = triggerRef?.current ?? previousFocus;
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [isOpen, triggerRef]);

  // Where the panels are drawers, the sticky, wrapping header stays above the drawer (stage actions stay
  // reachable), so the drawer must start exactly where the header ends. A fixed offset is
  // wrong whenever the header wraps or a banner shifts it; measure instead (see index.css).
  React.useEffect(() => {
    if (!isOpen) return undefined;
    const root = document.documentElement;
    const header = document.querySelector<HTMLElement>(".lh-header");
    if (!header) return undefined;
    const publish = () =>
      root.style.setProperty("--lh-header-height", `${Math.max(0, Math.ceil(header.getBoundingClientRect().bottom))}px`);
    publish();
    const frame = requestAnimationFrame(publish);
    window.addEventListener("resize", publish);
    window.addEventListener("scroll", publish, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(header);
    observer?.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", publish);
      window.removeEventListener("scroll", publish);
      observer?.disconnect();
      root.style.removeProperty("--lh-header-height");
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <>
      <div className={sheet ? "lh-drawer-backdrop lh-drawer-backdrop--clear" : "lh-drawer-backdrop"} onClick={onClose} aria-hidden="true" />
      <div
        ref={drawerRef}
        id={drawerId}
        className={sheet ? "lh-drawer lh-drawer--sheet" : "lh-drawer"}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <div className="lh-drawer-header">
          <h2 className="lh-drawer-title">{title}</h2>
          <button
            className="lh-icon-btn lh-drawer-close"
            onClick={onClose}
            aria-label={t("drawer.closeAria", { title })}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div ref={contentRef} className="lh-drawer-content">{children}</div>
      </div>
    </>
  );
};
