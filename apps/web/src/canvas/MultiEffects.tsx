// V5-F04, 0.2.6: the parts of the inspector for the shadows, blur and blend mode of many layers.
import * as React from "react";
import { Minus } from "lucide-react";
import type { Node } from "@layouthero/core";
import { ColourField } from "../components/ColourField.tsx";
import { NumberField, type NumberFieldInvalidReason } from "../components/NumberField.tsx";
import type { NumberLimits } from "../components/numberProblem.ts";
import { hexOf } from "../components/colour.ts";
import { useI18n } from "../i18n/index.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import { BlendSelect } from "./effectsControls.tsx";
import { blurOf, canLieBehind, shadowOf, type EffectChange } from "./effectsCommand.ts";
import { Cell, Tool } from "./SurfaceInspector.tsx";
import { shownSurface } from "./surfaceEdit.ts";

/** The value all of them have, or null when they differ. */
function common<T>(values: readonly T[]): T | null {
  return values.every((value) => value === values[0]) ? (values[0] ?? null) : null;
}

interface MultiEffectsProps {
  nodes: readonly Node[];
  /** Says how many of the selected layers a part stands for, when not all of them. */
  some: (count: number) => string | undefined;
  onChange: (change: EffectChange, label: string) => void;
  onInvalid: (reason: NumberFieldInvalidReason, limits: NumberLimits) => void;
}

export const MultiEffects: React.FC<MultiEffectsProps> = ({ nodes, some, onChange, onInvalid }) => {
  const { t } = useI18n();
  const id = React.useId();
  const shadowLayers = nodes.filter((node) => shadowOf(node) !== undefined);
  const shadows = shadowLayers.flatMap((node) => shadowOf(node) ?? []);
  const behindLayers = shadowLayers.filter((node) => shadowOf(node) && canLieBehind(node, shadowOf(node)!));
  const blurLayers = nodes.filter((node) => blurOf(node) !== undefined);
  const blurs = blurLayers.flatMap((node) => blurOf(node) ?? []);
  const blurKind = common(blurLayers.map((node) => blurOf(node)?.kind ?? "none"));
  const blend = common(nodes.map((node) => shownSurface(node).blend?.mode ?? "normal"));
  const [shadow] = shadows;
  const colour = shadow && shadows.every((item) => hexOf(item.color) === hexOf(shadow.color) && item.color.a === shadow.color.a) ? shadow.color : null;

  const shadowNumber = (key: "blur" | "offset_x" | "offset_y", label: string, short: string) => (
    <Cell short={short}>
      <NumberField
        id={`${id}-${key}`}
        ariaLabel={label}
        className="lh-inspector-input lh-surface-number"
        min={key === "blur" ? 0 : undefined}
        value={common(shadows.map((item) => item[key]))}
        mixedPlaceholder={t("multi.mixed")}
        onCommit={(value) => {
          onChange({ kind: "shadow", patch: { [key]: value } }, label);
          return true;
        }}
        onInvalid={(reason) => onInvalid(reason, { min: 0 })}
      />
    </Cell>
  );

  return (
    <>
      {shadowLayers.length > 0 ? (
        <InspectorSection id="shadows" title={t("surface.shadows")} open={shadows.length > 0} note={some(shadowLayers.length)}>
          {shadows.length < shadowLayers.length ? (
            <div className="lh-surface-row">
              <button type="button" className="lh-inspector-button" onClick={() => onChange({ kind: "addShadow", shadow: "outer" }, t("surface.shadows"))}>
                {t("multi.shadowAddOuter")}
              </button>
              <button type="button" className="lh-inspector-button" onClick={() => onChange({ kind: "addShadow", shadow: "inner" }, t("surface.shadows"))}>
                {t("multi.shadowAddInner")}
              </button>
            </div>
          ) : null}
          {shadow ? (
            <div className="lh-surface-item" data-multi-shadow="true">
              <div className="lh-surface-row">
                <ColourField
                  name={t("multi.shadowColor")}
                  ariaLabel={t("multi.shadowColor")}
                  value={colour}
                  placeholder={t("multi.mixed")}
                  mixed
                  onChange={(color) => onChange({ kind: "shadow", patch: { color } }, t("multi.shadowColor"))}
                />
                <Tool label={t("multi.shadowRemove")} icon={Minus} disabled={false} onClick={() => onChange({ kind: "removeShadow" }, t("surface.shadows"))} />
              </div>
              <div className="lh-surface-cells">
                {shadowNumber("offset_x", t("multi.shadowX"), t("surface.shadow.xShort"))}
                {shadowNumber("offset_y", t("multi.shadowY"), t("surface.shadow.yShort"))}
                {shadowNumber("blur", t("multi.shadowBlur"), t("surface.shadow.blurShort"))}
              </div>
              {behindLayers.length > 0 ? (
                <label className="lh-surface-check">
                  <input
                    type="checkbox"
                    checked={behindLayers.every((node) => shadowOf(node)!.behind === true)}
                    aria-label={t("multi.shadowBehind")}
                    onChange={(event) => onChange({ kind: "behind", behind: event.currentTarget.checked }, t("multi.shadowBehind"))}
                  />
                  {t("surface.shadow.behindShort")}
                </label>
              ) : null}
            </div>
          ) : null}
        </InspectorSection>
      ) : null}
      {blurLayers.length > 0 ? (
        <InspectorSection id="blur" title={t("surface.blur")} open={blurs.length > 0} note={some(blurLayers.length)}>
          <div className="lh-surface-row">
            <select
              className="lh-inspector-input"
              aria-label={t("multi.blurKind")}
              value={blurKind ?? ""}
              onChange={(event) => onChange({ kind: "blurKind", value: event.currentTarget.value as "none" | "background" | "layer" }, t("surface.blur"))}
            >
              {blurKind === null ? (
                <option value="" disabled>
                  {t("multi.mixed")}
                </option>
              ) : null}
              <option value="none">{t("surface.blur.none")}</option>
              {blurLayers.some((node) => node.kind !== "text") ? <option value="background">{t("surface.blur.background")}</option> : null}
              <option value="layer">{t("surface.blur.layer")}</option>
            </select>
            {blurs.length > 0 ? (
              <Cell short={t("surface.blur.radiusShort")}>
                <NumberField
                  id={`${id}-radius`}
                  ariaLabel={t("multi.blurRadius")}
                  className="lh-inspector-input lh-surface-number"
                  min={0}
                  value={common(blurs.map((item) => item.radius))}
                  mixedPlaceholder={t("multi.mixed")}
                  onCommit={(radius) => {
                    onChange({ kind: "blurRadius", radius }, t("multi.blurRadius"));
                    return true;
                  }}
                  onInvalid={(reason) => onInvalid(reason, { min: 0 })}
                />
              </Cell>
            ) : null}
          </div>
          {blurs.length > 0 ? (
            <label className="lh-surface-check">
              <input
                type="checkbox"
                checked={blurs.every((item) => item.progressive !== undefined)}
                aria-label={t("multi.blurProgressive")}
                onChange={(event) => onChange({ kind: "progressive", on: event.currentTarget.checked }, t("multi.blurProgressive"))}
              />
              {t("surface.blur.progressive")}
            </label>
          ) : null}
        </InspectorSection>
      ) : null}
      <InspectorSection id="blend" title={t("surface.blend")} open={blend !== "normal"}>
        <div className="lh-surface-row">
          <BlendSelect label={t("surface.blend.mode")} value={blend} disabled={false} onChange={(mode) => onChange({ kind: "blend", mode }, t("surface.blend.mode"))} />
        </div>
      </InspectorSection>
    </>
  );
};
