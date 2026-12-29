import * as React from "react";
import { Info } from "lucide-react";
import { useI18n } from "../i18n/index.ts";

/** Facts about the save (revision, space used) behind a small button of the status bar: known when asked for, quiet otherwise. */
export const SaveDetails: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const root = React.useRef<HTMLSpanElement>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  const panelId = React.useId();

  React.useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  return (
    <span
      ref={root}
      className="lh-save-details"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }}
      onBlur={(event) => {
        // Without a new target the window itself lost the focus: the facts stay then.
        if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="lh-save-details-button"
        aria-label={t("statusbar.saveDetails")}
        title={t("statusbar.saveDetails")}
        aria-expanded={open}
        aria-controls={panelId}
        data-testid="save-details"
        onClick={() => setOpen((value) => !value)}
      >
        <Info size={14} aria-hidden="true" />
      </button>
      <span id={panelId} className="lh-save-details-panel" role="group" tabIndex={-1} aria-label={t("statusbar.saveDetails")} hidden={!open}>
        {children}
      </span>
    </span>
  );
};
