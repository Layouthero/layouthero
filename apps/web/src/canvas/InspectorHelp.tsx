import * as React from "react";
import { CircleHelp } from "lucide-react";
import { useI18n } from "../i18n/index.ts";

/**
 * What a part of the inspector is for, behind a "?" in its heading. The values of a layer stay in view; the
 * sentence is there for the one who asks. Lies next to the summary, not in it: a button there is not one for everybody.
 */
export const InspectorHelpButton: React.FC<{ title: string; shown: boolean; onToggle: () => void }> = ({ title, shown, onToggle }) => {
  const { t } = useI18n();
  const label = t("inspector.help", { title });
  return (
    <button type="button" className="lh-inspector-button lh-inspector-button--icon lh-inspector-add" aria-label={label} title={label} aria-expanded={shown} onClick={onToggle}>
      <CircleHelp size={14} aria-hidden="true" />
    </button>
  );
};
