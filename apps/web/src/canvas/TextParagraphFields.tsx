import * as React from "react";
import {
  MAX_COORDINATE,
  MIN_LINE_HEIGHT,
  TEXT_ALIGNS,
  allFamilies,
  drawnFace,
  effectiveArtworkTheme,
  familyFaces,
  resolveNodeTypography,
  textAlignOf,
  textLetterSpacingOf,
  textLineHeightOf,
  type Document,
  type Node,
  type TextAlign,
} from "@layouthero/core";
import { ALargeSmall, AlignCenter, AlignLeft, AlignRight, UnfoldHorizontal, UnfoldVertical } from "lucide-react";
import { NumberField } from "../components/NumberField.tsx";
import { useI18n } from "../i18n/index.ts";
import { IconChoice } from "./IconChoice.tsx";
import { ProjectFontsContext } from "./projectFontsContext.ts";
import { TextRunFields } from "./TextRunFields.tsx";
import type { NodeCommandResult } from "./nodeCommand.ts";
import { drawnText, styleLetterSpacing, styleLineHeight, updateNodesTextCommand, type TextParagraphChange } from "./textParagraphCommand.ts";

const ALIGN_LABEL_KEYS = {
  left: "inspector.textAlign.left",
  center: "inspector.textAlign.center",
  right: "inspector.textAlign.right",
} as const;

/** The common value of all layers, or "mixed". */
function common<T>(values: readonly T[]): T | "mixed" {
  return values.every((value) => value === values[0]) ? values[0]! : "mixed";
}

/** `text.align` as a list; the empty choice leaves the side to the direction of the text. */
export const TextAlignSelect: React.FC<{
  id: string;
  value: TextAlign | null | "mixed";
  /** Name of the empty choice; "Auto" when it is left out. */
  emptyLabel?: string;
  disabled: boolean;
  onChange: (align: TextAlign | null) => void;
}> = ({ id, value, emptyLabel, disabled, onChange }) => {
  const { t } = useI18n();
  return (
    <select
      id={id}
      className="lh-inspector-input"
      value={value ?? ""}
      disabled={disabled}
      data-mixed={value === "mixed" ? "true" : "false"}
      onChange={(event) => onChange((event.currentTarget.value || null) as TextAlign | null)}
    >
      {value === "mixed" ? (
        <option value="mixed" disabled>
          {t("multi.mixed")}
        </option>
      ) : null}
      <option value="">{emptyLabel ?? t("inspector.textAlign.auto")}</option>
      {TEXT_ALIGNS.map((align) => (
        <option key={align} value={align}>
          {t(ALIGN_LABEL_KEYS[align])}
        </option>
      ))}
    </select>
  );
};

/** Family and weight of one text layer or of several: the faces the engine and the project have, not a list of the computer. */
const FontFields: React.FC<{
  document: Document;
  nodes: readonly Node[];
  disabled: boolean;
  run: (change: TextParagraphChange, label: string) => boolean;
}> = ({ document, nodes, disabled, run }) => {
  const { t } = useI18n();
  const theme = effectiveArtworkTheme(document);
  const styles = nodes.map((node) => resolveNodeTypography(document, node, theme));
  const faces = nodes.map((node, index) => drawnFace(node.text, styles[index], document.fonts));
  const family = common(faces.map((face) => face?.family ?? null));
  const weight = common(faces.map((face) => face?.weight ?? null));
  const weights = familyFaces(family === "mixed" || family === null ? "Inter" : family, document.fonts);
  const styled = styles.some((style) => style !== null);
  const familyLabel = t("inspector.fontFamily");
  const weightLabel = t("inspector.fontWeight");
  const manageFonts = React.useContext(ProjectFontsContext);
  const mixed = (
    <option value="mixed" disabled>
      {t("multi.mixed")}
    </option>
  );
  return (
    <div className="lh-inspector-grid" data-text-font="true">
      <select
        className="lh-inspector-input"
        aria-label={familyLabel}
        title={familyLabel}
        value={family ?? "missing"}
        disabled={disabled || styled}
        onChange={(event) => run({ family: event.currentTarget.value }, familyLabel)}
      >
        {family === "mixed" ? mixed : null}
        {family === null ? (
          <option value="missing" disabled>
            {nodes[0]?.text?.font_id}
          </option>
        ) : null}
        {allFamilies(document.fonts).map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      <select
        className="lh-inspector-input"
        aria-label={weightLabel}
        title={weightLabel}
        value={weight ?? "missing"}
        disabled={disabled || styled || family === null || (weights.length === 1 && weight !== "mixed")}
        onChange={(event) => run({ weight: Number(event.currentTarget.value) }, weightLabel)}
      >
        {weight === "mixed" ? mixed : null}
        {weight === null ? <option value="missing" disabled /> : null}
        {weights.map((face) => (
          <option key={face.id} value={face.weight}>
            {face.style}
          </option>
        ))}
      </select>
      {manageFonts ? (
        <button type="button" className="lh-inspector-button lh-fonts-manage" onClick={manageFonts}>
          {t("fonts.manage")}
        </button>
      ) : null}
    </div>
  );
};

/** Font, size, alignment, line height and letter spacing of one text layer or of several at once; every change is one undo step. */
export const TextParagraphFields: React.FC<{
  document: Document;
  pageId: string;
  /** Text layers only. */
  nodes: readonly Node[];
  disabled: boolean;
  /** Runs the change; `label` names the field for a message. False when it was refused. */
  apply: (built: NodeCommandResult, label: string) => boolean;
  onError: (message: string) => void;
  /** The size of the text, beside the height of its lines. Without it the size of all the layers together. */
  sizeField?: React.ReactNode;
}> = ({ document, pageId, nodes, disabled, apply, onError, sizeField }) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const align = common(nodes.map((node) => textAlignOf(node.text) ?? null));
  const own = common(nodes.map((node) => textLineHeightOf(node.text) ?? null));
  const styles = nodes.map((node) => styleLineHeight(document, node));
  const styled = styles.filter((height) => height !== null);
  const fromStyle = styled.length > 0 ? common(styles) : null;
  const ownSpacing = common(nodes.map((node) => textLetterSpacingOf(node.text) ?? 0));
  const styleSpacings = nodes.map((node) => styleLetterSpacing(document, node));
  const spaced = styleSpacings.filter((value) => value !== null);
  // Every layer as it is drawn, when a text style sets the spacing of any of them.
  const spacingFromStyle =
    spaced.length > 0 ? common(nodes.map((node) => drawnText(document, node).letterSpacing)) : null;
  const unusable = nodes.some(
    ({ text }) =>
      (text?.letter_spacing != null && textLetterSpacingOf(text) === undefined) ||
      (text?.align != null && textAlignOf(text) === undefined) ||
      (text?.line_height != null && textLineHeightOf(text) === undefined),
  );

  const run = (change: TextParagraphChange, label: string): boolean =>
    apply(updateNodesTextCommand({ document, pageId, ids: nodes.map((node) => node.id.value), change }), label);

  const alignLabel = t("inspector.textAlign");
  const heightLabel = t("inspector.lineHeight");
  const height = fromStyle ?? own;
  const spacingLabel = t("inspector.letterSpacing");
  const spacing = spacingFromStyle ?? ownSpacing;
  const sizeLabel = t("inspector.fontSize");
  const size = common(nodes.map((node) => drawnText(document, node).fontSize));
  return (
    <div className="lh-inspector-rows" data-text-paragraph="true">
      <FontFields document={document} nodes={nodes} disabled={disabled} run={run} />
      <div className="lh-inspector-grid lh-inspector-grid--three">
        {sizeField ?? (
          <div className="lh-inspector-field" data-short="" title={sizeLabel}>
            <ALargeSmall size={15} aria-hidden="true" />
            <NumberField
              id={`${idPrefix}-size`}
              label={sizeLabel}
              value={typeof size === "number" ? size : null}
              min={1}
              max={MAX_COORDINATE}
              mixedPlaceholder={t("multi.mixed")}
              disabled={disabled}
              readOnly={fromStyle !== null}
              describedBy={fromStyle !== null ? `${idPrefix}-style` : undefined}
              onCommit={(value) => run({ font_size: value }, sizeLabel)}
              onDelta={(delta) => run({ font_size_delta: delta }, sizeLabel)}
              onInvalid={() => onError(t("inspector.error.fontSize"))}
            />
          </div>
        )}
        <div className="lh-inspector-field" data-short="" title={heightLabel}>
          <UnfoldVertical size={14} aria-hidden="true" />
          <NumberField
            id={`${idPrefix}-line-height`}
            label={heightLabel}
            value={typeof height === "number" ? height : null}
            min={MIN_LINE_HEIGHT}
            max={MAX_COORDINATE}
            mixedPlaceholder={height === "mixed" ? t("multi.mixed") : t("inspector.lineHeight.auto")}
            disabled={disabled}
            readOnly={fromStyle !== null}
            describedBy={fromStyle !== null ? `${idPrefix}-style` : undefined}
            onCommit={(value) => run({ line_height: value }, heightLabel)}
            onDelta={(delta) => run({ line_height_delta: delta }, heightLabel)}
            onInvalid={() => onError(t("inspector.error.lineHeight", { min: MIN_LINE_HEIGHT }))}
          />
        </div>
        <div className="lh-inspector-field" data-short="" title={spacingLabel}>
          <UnfoldHorizontal size={14} aria-hidden="true" />
          <NumberField
            id={`${idPrefix}-letter-spacing`}
            label={spacingLabel}
            value={typeof spacing === "number" ? spacing : null}
            min={-MAX_COORDINATE}
            max={MAX_COORDINATE}
            mixedPlaceholder={t("multi.mixed")}
            disabled={disabled}
            readOnly={spacingFromStyle !== null}
            describedBy={spacingFromStyle !== null ? `${idPrefix}-style-spacing` : undefined}
            onCommit={(value) => run({ letter_spacing: value }, spacingLabel)}
            onDelta={(delta) => run({ letter_spacing_delta: delta }, spacingLabel)}
            onInvalid={() => onError(t("inspector.error.letterSpacing"))}
          />
        </div>
      </div>
      <IconChoice
        label={alignLabel}
        value={align === "mixed" ? null : (align ?? "auto")}
        mixed={t("multi.mixed")}
        disabled={disabled}
        onChange={(next) => run({ align: next === "auto" ? null : next }, alignLabel)}
        items={[
          { value: "auto", label: t("inspector.textAlign.auto"), icon: t("inspector.textAlign.auto") },
          { value: "left", label: t("inspector.textAlign.left"), icon: AlignLeft },
          { value: "center", label: t("inspector.textAlign.center"), icon: AlignCenter },
          { value: "right", label: t("inspector.textAlign.right"), icon: AlignRight },
        ]}
      />
      {/* One layer has its letters styled on the canvas. */}
      {nodes.length > 1 ? <TextRunFields document={document} pageId={pageId} nodes={nodes} disabled={disabled} apply={apply} onError={onError} /> : null}
      {fromStyle !== null ? (
        <p id={`${idPrefix}-style`} className="lh-inspector-hint">
          {t(styled.length === nodes.length ? "inspector.lineHeight.fromStyle" : "inspector.lineHeight.someFromStyle")}
        </p>
      ) : own !== null ? (
        <button
          type="button"
          className="lh-inspector-button lh-surface-quiet"
          disabled={disabled}
          onClick={() => run({ line_height: null }, heightLabel)}
        >
          {t("inspector.lineHeight.reset")}
        </button>
      ) : null}
      {spacingFromStyle !== null ? (
        <p id={`${idPrefix}-style-spacing`} className="lh-inspector-hint">
          {t(spaced.length === nodes.length ? "inspector.letterSpacing.fromStyle" : "inspector.letterSpacing.someFromStyle")}
        </p>
      ) : null}
      {unusable ? <p className="lh-inspector-hint">{t("inspector.textParagraphUnusable")}</p> : null}
    </div>
  );
};
