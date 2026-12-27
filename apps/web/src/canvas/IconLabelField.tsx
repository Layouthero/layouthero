import * as React from "react";
import { useStateOf } from "../components/useStateOf.ts";
import { useI18n } from "../i18n/index.ts";

/** The label of an icon swapped in an instance. Typing stays local; Enter or blur commits one override, Escape reverts. */
export const IconLabelField: React.FC<{
  id: string;
  value: string;
  disabled: boolean;
  onCommit: (value: string) => void;
}> = ({ id, value, disabled, onCommit }) => {
  const { t } = useI18n();
  const [draft, setDraft] = useStateOf(value, value);
  const commit = () => {
    if (draft === value) return;
    onCommit(draft);
  };
  return (
    <input
      id={id}
      data-testid="instance-icon-label"
      className="lh-inspector-input"
      value={draft}
      maxLength={200}
      placeholder={t("icons.decorative")}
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
