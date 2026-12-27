import * as React from "react";
import { useStateOf } from "../components/useStateOf.ts";

/** One text override. Typing stays local; Enter or blur commits one transaction, Escape reverts. */
export const TextOverrideField: React.FC<{
  id: string;
  value: string;
  overridden: boolean;
  placeholder: string;
  disabled: boolean;
  onCommit: (value: string) => void;
  onClear: () => void;
}> = ({ id, value, overridden, placeholder, disabled, onCommit, onClear }) => {
  const [draft, setDraft] = useStateOf(value, value);
  const commit = () => {
    if (draft === value) return;
    if (draft === "") {
      if (overridden) onClear();
      return;
    }
    onCommit(draft);
  };
  return (
    <input
      id={id}
      className="lh-inspector-input"
      value={draft}
      data-idle={draft === value ? "" : undefined}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          setDraft(value);
        }
      }}
    />
  );
};
