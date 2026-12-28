import * as React from "react";
import { createPortal } from "react-dom";

export interface MenuItem {
  id: string;
  label: string;
  onSelect: () => void;
  /** Destructive action: danger colour plus the label text carries the meaning. */
  danger?: boolean;
  disabled?: boolean;
  /** Why the item is off, shown on hover and by assistive tech. */
  title?: string;
  /** Shortcut hint shown on the right, already formatted for display. */
  shortcut?: string | null;
  /** A few words about what the item does, at the end of the row. */
  hint?: string;
  testId?: string;
  /** A sign before the label. In a menu where one item has it, the others keep its place free (`null`). */
  icon?: React.ReactNode;
  /** Draw a separator above this item. */
  separatorBefore?: boolean;
  /** How much of a row it takes on a phone: a quarter (its sign over its name) or a half. The whole row otherwise. */
  span?: 1 | 2;
}

export interface MenuProps {
  /** Accessible name of the trigger and of the menu. */
  label: string;
  /** Accessible name of the trigger when it says more than the menu; it must contain the visible text. */
  triggerLabel?: string;
  items: readonly MenuItem[];
  triggerTestId?: string;
  triggerClassName?: string;
  /** Visible trigger content; defaults to a vertical ellipsis. */
  triggerContent?: React.ReactNode;
  disabled?: boolean;
}

/**
 * Dropdown menu (Forma menu surface). Keyboard: Enter/Space/ArrowDown open, ArrowUp/Down and
 * Home/End move, typing a letter jumps to the next matching item, Esc closes and returns focus
 * to the trigger, Tab closes. Items keep their own test ids so existing actions stay reachable.
 */
export const Menu: React.FC<MenuProps> = ({
  label,
  triggerLabel = label,
  items,
  triggerTestId,
  triggerClassName = "lh-button lh-button--ghost lh-button--comfortable",
  triggerContent,
  disabled,
}) => {
  const [open, setOpen] = React.useState(false);
  const [above, setAbove] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const popRef = React.useRef<HTMLDivElement>(null);
  const pendingFocus = React.useRef<"first" | "last">("first");
  const typeahead = React.useRef({ text: "", timer: 0 });
  const menuId = React.useId();

  const enabledItems = () => enabledMenuItems(popRef.current);
  const rememberItem = useFocusOnAvailableItem(popRef);

  // The last row of a list has no room below: open upwards, so no action is cut off by the page edge.
  // With no room on either side the list scrolls until the whole menu shows.
  React.useLayoutEffect(() => {
    const pop = popRef.current?.getBoundingClientRect();
    const trigger = triggerRef.current?.getBoundingClientRect();
    if (!open || !pop || !trigger) return setAbove(false);
    const area = triggerRef.current?.closest(".lh-drawer-content, .lh-main")?.getBoundingClientRect();
    const roomBelow = Math.min(window.innerHeight, area?.bottom ?? Infinity) - trigger.bottom;
    const roomAbove = trigger.top - Math.max(0, area?.top ?? 0);
    const fits = pop.height + 4 <= roomBelow;
    const opensAbove = !fits && pop.height + 4 <= roomAbove;
    setAbove(opensAbove);
    if (!fits && !opensAbove) popRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);

  React.useEffect(() => {
    if (!open) return undefined;
    const list = enabledItems();
    // Placed by the layout effect above; the focus itself must not scroll the list under the menu.
    (pendingFocus.current === "last" ? list[list.length - 1] : list[0])?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!popRef.current?.contains(target) && !triggerRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const close = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const onTriggerKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      pendingFocus.current = event.key === "ArrowUp" ? "last" : "first";
      setOpen(true);
    }
  };

  const onMenuKeyDown = (event: React.KeyboardEvent) =>
    handleMenuKeyDown(event, popRef.current, typeahead.current, () => close(true), () => setOpen(false));

  return (
    <span className="lh-menu">
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        data-testid={triggerTestId}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={triggerLabel}
        disabled={disabled}
        onClick={() => {
          pendingFocus.current = "first";
          setOpen((value) => !value);
        }}
        onKeyDown={onTriggerKeyDown}
      >
        {triggerContent ?? <span aria-hidden="true">⋯</span>}
      </button>
      {open ? (
        <div ref={popRef} id={menuId} className={above ? "lh-menu-pop lh-menu-pop--above" : "lh-menu-pop"} role="menu" aria-label={label} onFocus={rememberItem} onKeyDown={onMenuKeyDown}>
          {items.map((item) => (
            <React.Fragment key={item.id}>
              {item.separatorBefore ? <div className="lh-menu-sep" role="separator" /> : null}
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={`lh-menu-item${item.danger ? " lh-menu-item--danger" : ""}`}
                data-testid={item.testId}
                disabled={item.disabled}
                onClick={() => {
                  close(true);
                  item.onSelect();
                }}
              >
                <MenuItemIcon icon={item.icon} />
                <span>{item.label}</span>
                {item.hint ? <small className="lh-menu-hint">{item.hint}</small> : null}
                {item.shortcut ? <kbd className="lh-keycap">{item.shortcut}</kbd> : null}
              </button>
            </React.Fragment>
          ))}
        </div>
      ) : null}
    </span>
  );
};

function MenuItemIcon({ icon }: { icon: React.ReactNode }): React.ReactElement | null {
  return icon === undefined ? null : <i className="lh-menu-icon" aria-hidden="true">{icon}</i>;
}

/**
 * An item can become unavailable while it has the focus ("Save", once the save is done). The browser then drops the
 * focus to the page, sometimes already before this effect runs, and the next arrow would move a layer instead. The
 * next item takes the focus. Returns the handler that remembers which item had it.
 */
function useFocusOnAvailableItem(popRef: React.RefObject<HTMLDivElement | null>): React.FocusEventHandler {
  const held = React.useRef<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    const pop = popRef.current;
    if (!pop) {
      held.current = null;
      return;
    }
    const active = document.activeElement;
    const lost = active === null || active === document.body ? held.current : pop.contains(active) ? (active as HTMLElement) : null;
    if (!lost || (lost.isConnected && !lost.matches(":disabled"))) return;
    const items = enabledMenuItems(pop);
    const after = lost.isConnected ? items.find((item) => lost.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING) : items[0];
    (after ?? items.at(-1))?.focus({ preventScroll: true });
  });
  return (event) => {
    held.current = event.target as HTMLElement;
  };
}

function enabledMenuItems(pop: HTMLElement | null): HTMLElement[] {
  return Array.from(pop?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []);
}

/** Shared menu keyboard model: arrows, Home/End, typeahead, Esc (restores focus), Tab closes. */
function handleMenuKeyDown(
  event: React.KeyboardEvent,
  pop: HTMLElement | null,
  state: { text: string; timer: number },
  closeAndRestore: () => void,
  closeOnly: () => void,
): void {
  const list = enabledMenuItems(pop);
  const index = list.indexOf(document.activeElement as HTMLElement);
  const focusAt = (next: number) => list[(next + list.length) % list.length]?.focus();
  switch (event.key) {
    case "ArrowDown": event.preventDefault(); focusAt(index + 1); return;
    case "ArrowUp": event.preventDefault(); focusAt(index - 1); return;
    case "Home": event.preventDefault(); focusAt(0); return;
    case "End": event.preventDefault(); focusAt(list.length - 1); return;
    case "Escape": event.preventDefault(); event.stopPropagation(); closeAndRestore(); return;
    case "Tab": closeOnly(); return;
    default:
  }
  if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== " ") {
    window.clearTimeout(state.timer);
    state.text += event.key.toLowerCase();
    state.timer = window.setTimeout(() => { state.text = ""; }, 600);
    const ordered = [...list.slice(index + 1), ...list.slice(0, index + 1)];
    ordered.find((element) => element.textContent?.trim().toLowerCase().startsWith(state.text))?.focus();
  }
}

/**
 * Context menu (Forma menu surface) opened at a point: right click, Shift+F10 or the Menu key.
 * Same item model and keyboard as Menu. Esc / item choice / outside press close it and the caller
 * restores focus through onClose(true).
 */
export interface ContextMenuProps {
  label: string;
  items: readonly MenuItem[];
  anchor: { x: number; y: number };
  onClose: (restoreFocus: boolean) => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ label, items, anchor, onClose }) => {
  const popRef = React.useRef<HTMLDivElement>(null);
  const typeahead = React.useRef({ text: "", timer: 0 });
  const [pos, setPos] = React.useState(anchor);
  const rememberItem = useFocusOnAvailableItem(popRef);

  React.useLayoutEffect(() => {
    const rect = popRef.current?.getBoundingClientRect();
    const width = rect?.width ?? 0;
    const height = rect?.height ?? 0;
    setPos({
      x: Math.max(4, Math.min(anchor.x, window.innerWidth - width - 4)),
      y: Math.max(4, Math.min(anchor.y, window.innerHeight - height - 4)),
    });
  }, [anchor]);

  React.useEffect(() => {
    enabledMenuItems(popRef.current)[0]?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!popRef.current?.contains(event.target as Node)) onClose(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // In a portal: a transformed ancestor (the phone panel sheet) would make
  // `fixed` relative to itself, and the viewport clamp above would miss.
  return createPortal(
    <div
      ref={popRef}
      className="lh-menu-pop lh-menu-pop--context"
      role="menu"
      aria-label={label}
      style={{ "--menu-x": `${pos.x}px`, "--menu-y": `${pos.y}px` } as React.CSSProperties}
      onFocus={rememberItem}
      onKeyDown={(event) =>
        handleMenuKeyDown(event, popRef.current, typeahead.current, () => onClose(true), () => onClose(false))
      }
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item) => (
        <React.Fragment key={item.id}>
          {item.separatorBefore ? <div className="lh-menu-sep" role="separator" /> : null}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={`lh-menu-item${item.danger ? " lh-menu-item--danger" : ""}`}
            data-span={item.span}
            data-testid={item.testId}
            disabled={item.disabled}
            title={item.title}
            onClick={() => {
              onClose(true);
              item.onSelect();
            }}
          >
            <MenuItemIcon icon={item.icon} />
            <span>{item.label}</span>
            {item.shortcut ? <kbd className="lh-keycap">{item.shortcut}</kbd> : null}
          </button>
        </React.Fragment>
      ))}
    </div>,
    document.body,
  );
};
