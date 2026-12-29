// V5-F08: the percent of the zoom is a button. Behind it: a value of one's own, the usual values, the fits and the
// frames of the page. A field and buttons, so it is a small dialog and not a menu.
import * as React from "react";
import { createPortal } from "react-dom";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";
import { MAX_ZOOM, MIN_ZOOM } from "./camera.ts";

export interface ZoomMenuItem {
  id: string;
  label: string;
  shortcut: string | null;
  /** Why it cannot run now; it is then off and says so. */
  disabled?: string | null;
  separatorBefore?: boolean;
  onSelect: () => void;
}

export interface ZoomMenuProps {
  zoom: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A value typed into the field, between the limits of the zoom. */
  onZoom: (zoom: number) => void;
  items: readonly ZoomMenuItem[];
}

const GAP = 4;

export const ZoomMenu: React.FC<ZoomMenuProps> = ({ zoom, open, onOpenChange, onZoom, items }) => {
  const { t, locale } = useI18n();
  const percent = Math.round(zoom * 100);
  const initial = formatLocaleNumber(percent, locale);
  // The field keeps its opening value and edits until the menu closes.
  const [{ draft, opened }, setValue] = useStateOf(open, { draft: initial, opened: initial });
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const field = React.useRef<HTMLDivElement>(null);
  const [place, setPlace] = React.useState<{ left: number; top: number } | null>(null);
  const label = t("viewport.zoom", { percent });

  const close = (focus: boolean) => {
    onOpenChange(false);
    if (focus) trigger.current?.focus();
  };

  React.useLayoutEffect(() => {
    if (!open) {
      setPlace(null);
      return;
    }
    const from = trigger.current!.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = panel.current!;
    // Under the percent; higher where the window is too low for that, so that every row is on the screen.
    setPlace({
      left: Math.max(GAP, Math.min(from.right - width, window.innerWidth - width - GAP)),
      top: Math.max(GAP, Math.min(from.bottom + GAP, window.innerHeight - height - GAP)),
    });
  }, [open]);

  React.useEffect(() => {
    if (!place) return;
    // With a finger the field waits: its keyboard would cover half of the menu.
    const first = window.matchMedia?.("(pointer: coarse)").matches ? panel.current?.querySelector("button") : field.current?.querySelector("input");
    first?.focus({ preventScroll: true });
    if (first instanceof HTMLInputElement) first.select();
  }, [place]);

  React.useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) onOpenChange(false);
    };
    const resized = () => onOpenChange(false);
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", resized);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", resized);
    };
  }, [open, onOpenChange]);

  const apply = (event: React.FormEvent) => {
    event.preventDefault();
    const typed = numberDraft(draft.replace("%", "").trim(), locale);
    if (!Number.isFinite(typed)) return;
    onZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, typed / 100)));
    close(true);
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="lh-button lh-button--ghost lh-button--compact lh-canvas-zoom"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        <span className="lh-sr-only">{label.slice(0, label.indexOf(String(percent)))}</span>
        {`${percent}%`}
      </button>
      {open
        ? createPortal(
            <div
              ref={panel}
              className="lh-zoom-menu"
              role="dialog"
              aria-label={t("zoomMenu.title")}
              style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: "hidden" }}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                close(true);
              }}
              onBlur={(event) => {
                const next = event.relatedTarget as Node | null;
                if (next && !panel.current?.contains(next) && next !== trigger.current) onOpenChange(false);
              }}
            >
              <form className="lh-zoom-menu-value" onSubmit={apply} noValidate>
                <label>
                  <span>{t("zoomMenu.value")}</span>
                  <div ref={field}>
                    <LocaleNumberInput value={draft} onChange={(draft) => setValue((previous) => ({ ...previous, draft }))} inputMode="numeric" autoComplete="off" />
                  </div>
                </label>
                <span aria-hidden="true">%</span>
                {/* The number pad of a phone has no Enter, so a typed value has a button as well. */}
                {draft !== opened ? (
                  <button type="submit" className="lh-button lh-button--compact">{t("zoomMenu.apply")}</button>
                ) : null}
              </form>
              {items.map((item) => (
                <React.Fragment key={item.id}>
                  {item.separatorBefore ? <div className="lh-menu-sep" role="separator" /> : null}
                  <button
                    type="button"
                    className="lh-menu-item"
                    data-zoom-item={item.id}
                    disabled={Boolean(item.disabled)}
                    title={item.disabled ?? undefined}
                    onClick={() => {
                      close(true);
                      item.onSelect();
                    }}
                  >
                    <span>{item.label}</span>
                    {item.shortcut ? <kbd className="lh-keycap">{item.shortcut}</kbd> : null}
                  </button>
                </React.Fragment>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
};
