import * as React from "react";
import type { LeftOutLayer } from "@layouthero/core";
import { DesignNodeButton } from "./DesignNodeButton.tsx";
import { onePiece, useI18n } from "../i18n/index.ts";

export const PRIVATE_LAYERS_SHOWN = 4;

export interface PrivateLayersNoteProps {
  leftOut: readonly LeftOutLayer[];
  included: boolean;
  onChange: (included: boolean) => void;
  /** The files view also says the project file always holds the whole project. */
  showProjectNote?: boolean;
  /** The page a layer lies on, when it lies on one; absent outside a router. */
  pageOf?: (nodeId: string) => string | undefined;
  projectId?: string;
}

/**
 * What the export leaves out: the outermost private and confidential layers, by name and by where they lie.
 * Shown only when there is something left out. The place does not change its height with the choice:
 * both sentences wrap to the same number of lines, and the list and the checkbox do not move.
 */
export function PrivateLayersNote({ leftOut, included, onChange, showProjectNote, pageOf, projectId }: PrivateLayersNoteProps) {
  const { t, tCount } = useI18n();
  const noteId = React.useId();
  if (leftOut.length === 0) return null;
  const layerItem = (layer: LeftOutLayer) => {
    const name = layer.name.trim() ? onePiece(layer.name) : t("review.layer.unnamed");
    const nameId = `${noteId}-${layer.id}`;
    const pageId = pageOf?.(layer.id);
    return (
      <li key={layer.id}>
        <span className="lh-layer-name" data-node-id={layer.id} id={nameId}>
          {name}
        </span>
        <span>{t(layer.where === "page" ? "deliver.private.onPage" : "deliver.private.inComponent", { holder: onePiece(layer.holderName) })}</span>
        {layer.inside > 0 ? <span>{tCount("deliver.private.inside", layer.inside)}</span> : null}
        {pageId && projectId ? <DesignNodeButton projectId={projectId} pageId={pageId} nodeId={layer.id} nameId={nameId} name={name} /> : null}
      </li>
    );
  };
  return (
    <div
      className="lh-private-layers"
      data-testid="private-layers"
      data-included={included ? "true" : "false"}
    >
      <p className={included ? "lh-inspector-status lh-inspector-status--warning" : "lh-private-layers-sentence"}>
        {tCount(included ? "deliver.private.included" : "deliver.private.leftOut", leftOut.length)}
      </p>
      <ul className="lh-note-layers">{leftOut.slice(0, PRIVATE_LAYERS_SHOWN).map(layerItem)}</ul>
      {leftOut.length > PRIVATE_LAYERS_SHOWN ? (
        <details className="lh-technical-details">
          <summary>{t("deliver.private.moreLayers", { count: leftOut.length - PRIVATE_LAYERS_SHOWN })}</summary>
          <ul className="lh-note-layers">{leftOut.slice(PRIVATE_LAYERS_SHOWN).map(layerItem)}</ul>
        </details>
      ) : null}
      <label className="lh-checkbox">
        <input
          type="checkbox"
          data-testid="private-layers-include"
          checked={included}
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
        {t("deliver.private.include")}
      </label>
      {showProjectNote ? <p className="lh-hint lh-private-layers-project">{t("deliver.private.projectAlways")}</p> : null}
    </div>
  );
}
