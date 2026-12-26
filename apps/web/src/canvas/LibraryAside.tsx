import * as React from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, X } from "lucide-react";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";

/** The class of a host that lies over the list itself. */
const IN_PLACE = "lh-library-host--here";

/**
 * What is being edited in the library, in the panel on the other side: there it has room, and the list stays whole.
 * Without that panel it takes the place of the list, and the cross is an arrow back to it (LibraryInPlace).
 * It takes the focus when an item is opened. Escape and the cross close it.
 */
export const LibraryAside: React.FC<{
  host: HTMLElement;
  title: string;
  /** The item that is open; another one takes the focus again. */
  itemId: string | null;
  /** The last message of the library: here it is next to the button that caused it. */
  status: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ host, title, itemId, status, onClose, children }) => {
  const { t } = useI18n();
  const headingId = React.useId();
  const panel = React.useRef<HTMLElement>(null);
  const inPlace = host.classList.contains(IN_PLACE);
  // What is under the form is hidden by this attribute (index.css).
  React.useLayoutEffect(() => {
    host.setAttribute("data-open", "");
    return () => host.removeAttribute("data-open");
  }, [host]);
  React.useEffect(() => {
    // The list was scrolled to the row that was pressed; the form begins at its title.
    if (inPlace) host.closest(".lh-drawer-content, .lh-design-panel-scroll")?.scrollTo?.(0, 0);
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: inPlace });
  }, [itemId, inPlace, host]);
  return createPortal(
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape closes it, as a dialog
    <section
      ref={panel}
      className="lh-library lh-library-aside"
      aria-labelledby={headingId}
      tabIndex={-1}
      data-testid="library-aside"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <header>
        <h2 id={headingId}>{title}</h2>
        <Button className="lh-project-tool" variant="icon" size="compact" title={t(inPlace ? "library.backToList" : "library.closeEditor")} onClick={onClose}>
          {inPlace ? <ArrowLeft size={16} aria-hidden="true" /> : <X size={16} aria-hidden="true" />}
          <span className="lh-sr-only">{t(inPlace ? "library.backToList" : "library.closeEditor")}</span>
        </Button>
      </header>
      {children}
      {status}
    </section>,
    host,
  );
};

/** The library with its own place for a form, used while the panel on the other side is not there to take it. */
export const LibraryInPlace: React.FC<{ children: (host: HTMLElement | null) => React.ReactNode }> = ({ children }) => {
  const [host, setHost] = React.useState<HTMLElement | null>(null);
  return (
    <>
      <div className={IN_PLACE} ref={setHost} />
      {children(host)}
    </>
  );
};
