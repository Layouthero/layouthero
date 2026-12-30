// On a phone the inspector is a drawer, so above the tools stands what is chosen, its size and the way to its properties.
import * as React from "react";
import type { Page } from "@layouthero/core";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "../components/Button";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { NodeKindIcon, pictureKind } from "./NodeKindIcon.tsx";
import { shownGeometry } from "./shownGeometry.ts";
import type { SceneBox } from "./types.ts";

export const SelectedLayerBar: React.FC<{
  page: Page;
  selection: readonly string[];
  projectedNodes: readonly SceneBox[] | null;
  onOpen: () => void;
}> = ({ page, selection, projectedNodes, onOpen }) => {
  const { t, locale } = useI18n();
  const node = selection.length === 1 ? page.nodes.find((item) => item.id.value === selection[0]) : undefined;
  const size = node ? shownGeometry(page, node, projectedNodes) : null;
  const number = (value: number) => formatLocaleNumber(Math.round(value), locale);
  if (selection.length === 0 || (selection.length === 1 && !node)) return null;
  return (
    <div className="lh-selected-bar" role="group" aria-label={t("design.selected.aria")} data-testid="selected-bar">
      {node ? <NodeKindIcon kind={pictureKind(node)} /> : null}
      <span className="lh-selected-bar-name" title={node ? layerLabel(node.name) : undefined}>{node ? layerLabel(node.name) : t("multi.count", { count: selection.length })}</span>
      {size ? <span className="lh-selected-bar-size">{`${number(size.width)} × ${number(size.height)}`}</span> : null}
      <Button variant="ghost" size="compact" aria-haspopup="dialog" onClick={onOpen}>
        <SlidersHorizontal size={16} aria-hidden="true" />
        {t("design.selected.properties")}
      </Button>
    </div>
  );
};
