// V5-F05 (0.3.1): the variable of one color or one stroke width inside the appearance of a layer: a choice
// under the field, and for a color the share of the variable's color that the place takes.

import * as React from "react";
import {
  scopeAllows,
  type Document,
  type ItemTokenProperty,
  type SurfaceItemRef,
  type Token,
  type TokenScope,
} from "@layouthero/core";
import type { ColourVariables } from "../components/ColourField.tsx";
import { NumberField } from "../components/NumberField.tsx";
import { useI18n } from "../i18n/index.ts";
import { colorOffers } from "./colorMatch.ts";
import type { SurfaceBuild } from "./surfaceEdit.ts";

/** Where the place lies, as scopes name it. */
function scopeOf(place: SurfaceItemRef, property: ItemTokenProperty): TokenScope {
  if (property === "width") return "stroke_width";
  if (place.stop !== undefined) return "gradient";
  return place.list === "fills" ? "fill" : place.list === "strokes" ? "stroke" : "shadow";
}

function binding(document: Document, nodeId: string, place: SurfaceItemRef, property: ItemTokenProperty, tokenId: string): SurfaceBuild {
  return {
    ok: true,
    batch: {
      expected_revision: document.manifest.revision,
      operations: [{ kind: "BindItemToken", node_id: { value: nodeId }, ...place, property, token_id: tokenId ? { value: tokenId } : null }],
    },
  };
}

/** What the eyedropper of one place's color may offer, and how the offer is used. */
export function itemColourVariables(document: Document, nodeId: string, place: SurfaceItemRef, apply: (built: SurfaceBuild) => boolean): ColourVariables {
  return {
    offers: () => colorOffers(document, scopeOf(place, "color")),
    onUse: (tokenId) => void apply(binding(document, nodeId, place, "color", tokenId)),
  };
}

const fits = (token: Token, property: ItemTokenProperty): boolean =>
  property === "color" ? token.kind.kind === "color" : token.kind.kind === "number" || token.kind.kind === "spacing" || token.kind.kind === "radius";

export interface ItemTokenProps {
  document: Document;
  nodeId: string;
  place: SurfaceItemRef;
  property: ItemTokenProperty;
  /** The name of the value the variable is for, as the field over it says it. */
  label: string;
  tokenId: string | undefined;
  /** The share of the variable's color, 0 to 1; only of a color. */
  factor?: number | undefined;
  onFactor?: ((factor: number) => boolean) | undefined;
  /** Lets the token go and keeps the value that is seen at the place. */
  onDetach: () => boolean;
  disabled: boolean;
  apply: (built: SurfaceBuild) => boolean;
  onError: (message: string) => void;
}

export function ItemToken({ document, nodeId, place, property, label, tokenId, factor, onFactor, onDetach, disabled, apply, onError }: ItemTokenProps) {
  const { t } = useI18n();
  const id = React.useId();
  const scope = scopeOf(place, property);
  const current = document.tokens.find((token) => token.id.value === tokenId);
  // A variable that may not be used here is not offered; one that is used already stays in the list.
  const offered = document.tokens.filter((token) => fits(token, property) && (token.id.value === tokenId || scopeAllows(token, scope)));
  if (offered.length === 0 && !tokenId) return null;
  const bind = (next: string) => (next ? apply(binding(document, nodeId, place, property, next)) : onDetach());
  const percent = Math.round((factor ?? 1) * 100);
  return (
    <div className="lh-surface-row lh-item-token" data-item-token={`${place.list}-${place.item}${place.stop ? `-${place.stop}` : ""}-${property}`}>
      <select className="lh-inspector-input" aria-label={t("surface.token.for", { field: label })} value={tokenId ?? ""} disabled={disabled} onChange={(event) => bind(event.currentTarget.value)}>
        <option value="">{t(property === "width" ? "surface.token.noWidth" : "surface.token.noColor")}</option>
        {offered.map((token) => (
          <option key={token.id.value} value={token.id.value}>
            {token.name}
          </option>
        ))}
      </select>
      {tokenId && onFactor ? (
        <span className="lh-surface-cell" data-unit="%">
          <NumberField
            id={`${id}-factor`}
            ariaLabel={t("surface.token.opacity", { field: label })}
            className="lh-inspector-input lh-surface-number"
            value={percent}
            disabled={disabled}
            onCommit={(next) => (next >= 0 && next <= 100 ? onFactor(next / 100) : (onError(t("surface.error.number")), false))}
            onInvalid={() => onError(t("surface.error.number"))}
          />
        </span>
      ) : null}
      {current && !scopeAllows(current, scope) ? <p className="lh-library-warning" role="status">{t("surface.token.outside", { name: current.name })}</p> : null}
    </div>
  );
}
