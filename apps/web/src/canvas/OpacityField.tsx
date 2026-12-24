import * as React from "react";
import type { Document, Node } from "@layouthero/core";
import { Blend } from "lucide-react";
import { NumberField } from "../components/NumberField.tsx";
import { useI18n } from "../i18n/index.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";
import { opacityCommand, opacityPercent } from "./opacityCommand.ts";

/** The opacity of one or several layers, in per cent. */
export const OpacityField: React.FC<{
  document: Document;
  pageId: string;
  nodes: readonly Node[];
  disabled: boolean;
  apply: (built: NodeCommandResult) => boolean;
  onError: (message: string) => void;
}> = ({ document, pageId, nodes, disabled, apply, onError }) => {
  const { t } = useI18n();
  const id = React.useId();
  const values = nodes.map(opacityPercent);
  const ids = nodes.map((node) => node.id.value);
  return (
    <div className="lh-inspector-grid" dir="ltr">
      <div className="lh-inspector-field" data-short="" data-unit="%" title={t("inspector.layerOpacity")}>
        <Blend size={14} aria-hidden="true" />
        <NumberField
          key={ids.join(" ")}
          id={id}
          label={t("inspector.layerOpacity")}
          value={values.every((value) => value === values[0]) ? values[0]! : null}
          mixedPlaceholder={t("multi.mixed")}
          min={0}
          max={100}
          disabled={disabled}
          data={{ "data-layer-opacity": "" }}
          onCommit={(set) => apply(opacityCommand(document, pageId, ids, { set }))}
          onDelta={(delta) => apply(opacityCommand(document, pageId, ids, { delta }))}
          onInvalid={() => onError(t("inspector.error.layerOpacity"))}
        />
      </div>
    </div>
  );
};
