import * as React from "react";
import { useStateOf } from "../components/useStateOf.ts";

/** A text field that commits once, on Enter or on leaving it; Escape takes the text back. */
export const CommitInput: React.FC<{
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  value: string;
  disabled: boolean;
  placeholder?: string;
  onCommit: (value: string) => void;
}> = ({ value, onCommit, ...rest }) => {
  const [draft, setDraft] = useStateOf(value, value);
  const commit = () => {
    if (draft === value) return;
    onCommit(draft);
    // A change that is refused, or waits for a yes, leaves the stored value in the field.
    setDraft(value);
  };
  return (
    <input
      {...rest}
      className="lh-inspector-input"
      value={draft}
      data-idle={draft === value ? "" : undefined}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape" && draft !== value) {
          event.stopPropagation();
          setDraft(value);
        }
      }}
    />
  );
};
