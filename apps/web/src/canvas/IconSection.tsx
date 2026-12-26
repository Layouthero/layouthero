// V5-F09: the "Icon" part of the inspector, for one selected icon or many. What is in it is read when the first
// icon is selected.
import * as React from "react";
import { iconOf, type Document, type Node } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import { IconSwapContext } from "./iconLibrary.ts";
import type { CanvasBatch } from "./types.ts";

const IconInspector = React.lazy(() => import("./IconInspector.tsx").then((module) => ({ default: module.IconInspector })));

/** Nothing when not every one of the layers is an icon, or one of several was turned into paths. */
export const IconSection: React.FC<{
  document: Document;
  nodes: readonly Node[];
  disabled: boolean;
  apply: (batch: CanvasBatch) => boolean;
  onError: (message: string) => void;
  onInfo: (message: string) => void;
  /** Many layers have no color field of their own here; one layer keeps the panel's. */
  withColor: boolean;
}> = ({ nodes, ...rest }) => {
  const { t } = useI18n();
  const swap = React.useContext(IconSwapContext);
  const records = nodes.map((node) => iconOf(node));
  if (nodes.length === 0 || !records.every(Boolean) || (nodes.length > 1 && records.some((record) => record!.detached))) return null;
  return (
    <InspectorSection id="icon" title={t("icons.heading")} open>
      <React.Suspense fallback={<p className="lh-inspector-hint" role="status">{t("icons.loading")}</p>}>
        <IconInspector {...rest} nodes={nodes} onSwap={swap ? () => swap({ kind: "layers", ids: nodes.map((node) => node.id.value) }) : null} />
      </React.Suspense>
    </InspectorSection>
  );
};
