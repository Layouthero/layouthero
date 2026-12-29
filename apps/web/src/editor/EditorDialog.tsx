import * as React from "react";
import { keepTab } from "../components/tabStops.ts";

export interface EditorDialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  /** Extra class for variants (palette). */
  className?: string;
}

export const EditorDialog: React.FC<EditorDialogProps> = ({ open, title, onClose, children, onKeyDown, className }) => {
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const onCloseRef = React.useRef(onClose);
  const onKeyDownRef = React.useRef(onKeyDown);
  onCloseRef.current = onClose;
  onKeyDownRef.current = onKeyDown;

  React.useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    const dialog = dialogRef.current;
    dialog?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    // A window with nothing to fill in takes the keyboard itself: otherwise Escape and Tab stay behind it.
    if (dialog && !dialog.contains(document.activeElement)) dialog.focus();

    const trap = (event: KeyboardEvent) => {
      if (!dialog) return;
      // A button that went away with what it did takes the focus with it: Escape still belongs to the window.
      if (event.key === "Escape" && document.activeElement === document.body && !event.isComposing) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      keepTab(event, dialog);
    };
    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open]);

  if (!open) return null;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
      return;
    }
    onKeyDownRef.current?.(event);
  };

  return (
    <>
      <div className="lh-editor-backdrop" onClick={() => onCloseRef.current()} />
      <div
        ref={dialogRef}
        className={className ? `lh-editor-dialog ${className}` : "lh-editor-dialog"}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        {children}
      </div>
    </>
  );
};
