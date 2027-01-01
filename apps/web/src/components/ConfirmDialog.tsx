import * as React from "react";
import { createPortal } from "react-dom";
import { keepTab, tabStops } from "./tabStops.ts";

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Message body. */
  children: React.ReactNode;
  /** Buttons, last one is the confirm action. Put `data-autofocus` on the safest one (Cancel). */
  actions: React.ReactNode;
  /** Visual tone of the title row; destructive confirmations show a danger accent. */
  tone?: "default" | "danger";
  /** Room for a form or for two pictures side by side. */
  size?: "default" | "medium" | "wide";
}

// A dialog that opens after an answer of a server: its button was disabled meanwhile and has lost the focus. This remembers it.
let lastFocused: Element | null = null;
if (typeof document !== "undefined") document.addEventListener("focusin", (event) => { lastFocused = event.target as Element; }, true);

const openers = new WeakMap<Element, HTMLElement>();
/** What opened the dialog that holds `element`. Undefined outside a dialog. */
export function openerOf(element: Element): HTMLElement | undefined {
  const dialog = element.closest("[role=dialog]");
  return dialog ? openers.get(dialog) : undefined;
}

/**
 * Centred modal for confirmations (Forma dialog: scrim without blur, 12px radius, title row,
 * right-aligned actions). Side panels keep using Drawer. Focus is trapped, the element marked
 * `data-autofocus` (the safest action) receives focus first, Esc closes and focus returns to the
 * element that opened it. It stands at the end of the page: a side panel that slides in would hold it inside itself.
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({ open, onClose, title, children, actions, tone = "default", size = "default" }) => {
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  const bodyId = React.useId();
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  React.useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return undefined;
    const active = document.activeElement;
    const previous = active === null || active === document.body ? lastFocused : active;
    if (previous instanceof HTMLElement) openers.set(dialog, previous);
    const previousOverflow = document.body.style.overflow;
    const frame = requestAnimationFrame(() => {
      (dialog.querySelector<HTMLElement>("[data-autofocus]") ?? tabStops(dialog)[0] ?? dialog).focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      // With one dialog opened from another, the keys belong to the one in front: the last on the page.
      const overlays = document.querySelectorAll(".lh-modal-overlay");
      if (overlays[overlays.length - 1] !== dialog.parentElement) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      keepTab(event, dialog);
    };
    document.addEventListener("keydown", onKeyDown);
    document.body.style.overflow = "hidden";
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="lh-modal-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        ref={dialogRef}
        className={`lh-modal${tone === "danger" ? " lh-modal--danger" : ""}${size === "default" ? "" : ` lh-modal--${size}`}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        // A short question is read out with its title. A form or a list is not: it would be read as one long sentence.
        aria-describedby={size === "default" ? bodyId : undefined}
        tabIndex={-1}
      >
        <div className="lh-modal-head">
          <h2 id={titleId} className="lh-modal-title">{title}</h2>
        </div>
        <div id={bodyId} className="lh-modal-body">{children}</div>
        <div className="lh-modal-foot">{actions}</div>
      </div>
    </div>,
    document.body,
  );
};
