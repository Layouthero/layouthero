// P1-B-17: one part of the inspector that can be closed. A part without content starts closed; what the user
// opens or closes stays that way for every layer until the page is loaded again.
import * as React from "react";
import { Plus } from "lucide-react";
import { InspectorHelpButton } from "./InspectorHelp.tsx";

const chosen = new Map<string, boolean>();

export interface InspectorSectionProps {
  /** The part, the same for every layer. */
  id: string;
  title: string;
  /** Open until the user decides. Pass whether the part holds something, or `true` for the everyday ones. */
  open: boolean;
  /** Increment to open the part programmatically. */
  openRequest?: number;
  /** Short content of the part, readable while it is closed. */
  note?: string | number | undefined;
  /** A plus in the heading that adds one item and opens the part, so an empty part takes one row. */
  add?: { label: string; disabled: boolean; onAdd: () => void };
  /** What the part is for, behind a "?" in the heading. Not together with `add`: both stand in the same place. */
  help?: string;
  "data-testid"?: string;
  /** Told when the person opens or closes the part, so a caller can read only while it is open. */
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}

export const InspectorSection: React.FC<InspectorSectionProps> = ({ id, title, open: byContent, openRequest, note, add, help, onOpenChange, children, ...rest }) => {
  const [helped, setHelped] = React.useState(false);
  const [choice, setChoice] = React.useState(() => chosen.get(id));
  const open = choice ?? byContent;
  const choose = (next: boolean) => {
    chosen.set(id, next);
    setChoice(next);
    onOpenChange?.(next);
  };
  React.useLayoutEffect(() => {
    if (!openRequest) return;
    chosen.set(id, true);
    setChoice(true);
    onOpenChange?.(true);
  }, [openRequest, id, onOpenChange]);
  const part = (
    <details
      {...rest}
      className="lh-inspector-section"
      data-section={id}
      open={open}
      onToggle={(event) => {
        // The event also comes from a section inside this one, and after a change made here.
        const next = event.currentTarget.open;
        if (event.target !== event.currentTarget || next === open) return;
        choose(next);
      }}
    >
      <summary>
        <h3 className="lh-inspector-heading">{title}</h3>
        {note !== undefined && note !== "" ? <span className="lh-inspector-note">{note}</span> : null}
      </summary>
      <div className="lh-inspector-section-body">
        {help && helped ? <p className="lh-inspector-hint">{help}</p> : null}
        {children}
      </div>
    </details>
  );
  if (help) {
    return (
      <div className="lh-inspector-part">
        {part}
        <InspectorHelpButton
          title={title}
          shown={open && helped}
          onToggle={() => {
            setHelped(!(open && helped));
            choose(true);
          }}
        />
      </div>
    );
  }
  if (!add) return part;
  return (
    <div className="lh-inspector-part">
      {part}
      <button
        type="button"
        className="lh-inspector-button lh-inspector-button--icon lh-inspector-add"
        aria-label={add.label}
        title={add.label}
        disabled={add.disabled}
        onClick={() => {
          choose(true);
          add.onAdd();
        }}
      >
        <Plus size={15} aria-hidden="true" />
      </button>
    </div>
  );
};
