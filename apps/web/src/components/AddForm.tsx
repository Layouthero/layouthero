// A form that adds one more thing to a list: it is there while the list is empty; later a button with a plus beside the
// name of the list opens it. What was typed stays when it is closed.
import * as React from "react";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/index.ts";
import { Button } from "./Button.tsx";

export interface AddFormState {
  open: boolean;
  /** The list is empty: the form cannot be closed, and nothing has to open it. */
  first: boolean;
  id: string;
  button: React.RefObject<HTMLButtonElement | null>;
  form: React.RefObject<HTMLElement | null>;
  /** Opens the form with the keyboard in its first field. */
  show: () => void;
  /** Closes it; the keyboard, if it was inside, goes to the button. */
  close: () => void;
}

export function useAddForm(count: number): AddFormState {
  const first = count === 0;
  // Open from the start stays open: the first entry may be saved and still need another look (its test failed).
  const [wanted, setWanted] = React.useState(first);
  React.useEffect(() => { if (first) setWanted(true); }, [first]);
  const open = first || wanted;
  const button = React.useRef<HTMLButtonElement>(null);
  const form = React.useRef<HTMLElement>(null);
  const focus = React.useRef<"form" | "button" | null>(null);
  const [asked, setAsked] = React.useState(0);
  const show = React.useCallback(() => {
    focus.current = "form";
    setWanted(true);
    setAsked((times) => times + 1);
  }, []);
  const close = React.useCallback(() => {
    if (form.current?.contains(window.document.activeElement)) focus.current = "button";
    setWanted(false);
    setAsked((times) => times + 1);
  }, []);
  // A layout effect: a plain one of the first render may still wait when the press comes, and would use the target up.
  React.useLayoutEffect(() => {
    const target = focus.current;
    focus.current = null;
    if (target === "form") form.current?.querySelector<HTMLElement>("input, select, textarea")?.focus();
    if (target === "button") button.current?.focus();
  }, [asked]);
  return { open, first, id: React.useId(), button, form, show, close };
}

/** The name of the list and, at its end, the button that adds to it. The open form has a button of its own to close it. */
export function AddFormHead({ add, title, label }: { add: AddFormState; title: string; label: string }): React.ReactElement {
  return (
    <div className="lh-setting-card-head lh-add-head">
      <h3>{title}</h3>
      {add.open ? null : (
        <Button ref={add.button} variant="ghost" size="compact" className="lh-add-button" onClick={add.show}>
          <Plus size={16} aria-hidden="true" />
          {label}
        </Button>
      )}
    </div>
  );
}

export function AddForm({ add, title, testId, onClose, children }: { add: AddFormState; title: string; testId: string; onClose?: () => void; children: React.ReactNode }): React.ReactElement {
  const { t } = useI18n();
  const heading = `${add.id}-title`;
  return (
    <section ref={add.form} className="lh-local-section lh-add-form" data-first={add.first || undefined} aria-labelledby={heading} data-testid={testId} hidden={!add.open}>
      <div className="lh-setting-card-head">
        <h3 id={heading}>{title}</h3>
        {add.first ? null : (
          <Button type="button" variant="ghost" size="compact" onClick={() => { add.close(); onClose?.(); }}>{t("conn.form.close")}</Button>
        )}
      </div>
      {children}
    </section>
  );
}
