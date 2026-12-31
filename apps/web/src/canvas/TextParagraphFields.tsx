import * as React from "react";
import type { SceneBox } from "./types.ts";
import {
  MAX_COORDINATE,
  MAX_LINE_LIMIT,
  MAX_PARAGRAPH_PX,
  MIN_LINE_HEIGHT,
  TEXT_ALIGNS,
  allFamilies,
  drawnFace,
  styleFace,
  effectiveArtworkTheme,
  familyFaces,
  resolveNodeTypography,
  runsOf,
  textAlignOf,
  textJustified,
  textLayoutValueError,
  textLetterSpacingOf,
  textLineHeightOf,
  textLineLimitOf,
  textWrapOf,
  type TextWrap,
  textParagraphIndentOf,
  textParagraphSpacingOf,
  textTrimOf,
  textVerticalAlignOf,
  TEXT_LAYOUT_KEYS,
  type Document,
  type Node,
  type TextAlign,
  TEXT_LANGUAGES,
  needsCjkFont,
  textLanguageOf,
  type TextLanguage,
} from "@layouthero/core";
import {
  ALargeSmall,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  ArrowRightToLine,
  ListEnd,
  SeparatorHorizontal,
  UnfoldHorizontal,
  UnfoldVertical,
} from "lucide-react";
import { NumberField } from "../components/NumberField.tsx";
import { useI18n } from "../i18n/index.ts";
import { IconChoice } from "./IconChoice.tsx";
import { ProjectFontsContext, ReplaceFontsContext } from "./projectFontsContext.ts";
import { hasSymbols } from "./symbolPicker.ts";
import { SymbolPickerContext } from "./symbolPickerContext.ts";
import { TextRunFields } from "./TextRunFields.tsx";
import { WidthTextContext } from "./widthTextContext.ts";
import { TextListFields, hasListSettings } from "./TextListFields.tsx";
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
  const openSymbols = React.useContext(SymbolPickerContext);
  // A family of symbols is one whose file has mostly private-use letters; only then is the picker offered.
  const symbolFont =
    openSymbols && family !== null && family !== "mixed"
      ? document.fonts?.find((font) => font.family === family && hasSymbols(font))
      : undefined;
  const replaceFonts = React.useContext(ReplaceFontsContext);
  // A chosen layer, or its text style, names a font that is not here.
  const lacksFont = faces.some((face) => !face) || styles.some((style) => style !== null && !styleFace(style, document.fonts));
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
        {/* A variable file has weights between the named ones. */}
        {typeof weight === "number" && !weights.some((face) => face.weight === weight) ? <option value={weight}>{weight}</option> : null}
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
      {symbolFont ? (
        <button type="button" className="lh-inspector-button lh-fonts-manage" disabled={disabled} onClick={() => openSymbols!(symbolFont)}>
          {t("symbols.button")}
        </button>
      ) : null}
      {replaceFonts && lacksFont ? (
        <button type="button" className="lh-inspector-button lh-fonts-manage" onClick={replaceFonts}>
          {t("replaceFonts.open")}
        </button>
      ) : null}
    </div>
  );
};

/** Lists, vertical place, paragraph spacing, first line indent, line limit, wrapping and trim: the rarer fields, folded until a layer has one of them. */
const ParagraphMore: React.FC<{
  nodes: readonly Node[];
  disabled: boolean;
  run: (change: TextParagraphChange, label: string) => boolean;
  onError: (message: string) => void;
}> = ({ nodes, disabled, run, onError }) => {
  const { t } = useI18n();
  const id = React.useId();
  const spacing = common(nodes.map((node) => textParagraphSpacingOf(node.text) ?? 0));
  const indent = common(nodes.map((node) => textParagraphIndentOf(node.text) ?? 0));
  const trim = common(nodes.map((node) => textTrimOf(node.text) !== undefined));
  const vertical = common(nodes.map((node) => textVerticalAlignOf(node.text) ?? "top"));
  const verticalLabel = t("inspector.textVertical");
  const limit = common(nodes.map((node) => textLineLimitOf(node.text) ?? 0));
  const limitLabel = t("inspector.lineLimit");
  const wrap = common(nodes.map((node) => textWrapOf(node.text) ?? "normal"));
  const wrapLabel = t("inspector.wrap");
  const language = common(nodes.map((node) => textLanguageOf(node.text) ?? "project"));
  const languageLabel = t("inspector.textLanguage");
  const lettersWithLanguage = language !== "project" || nodes.some((node) => needsCjkFont(node.text?.characters ?? ""));
  const [open, setOpen] = React.useState(spacing !== 0 || indent !== 0 || trim !== false || vertical !== "top" || limit !== 0 || wrap !== "normal" || hasListSettings(nodes) || language !== "project");
  const number = (
    key: "paragraph_spacing" | "paragraph_indent",
    value: number | "mixed",
    label: string,
    Icon: typeof SeparatorHorizontal,
  ) => (
    <div className="lh-inspector-field" data-short="" title={label}>
      <Icon size={14} aria-hidden="true" />
      <NumberField
        id={`${id}-${key}`}
        label={label}
        value={typeof value === "number" ? value : null}
        min={0}
        max={MAX_PARAGRAPH_PX}
        mixedPlaceholder={t("multi.mixed")}
        disabled={disabled}
        onCommit={(px) => run({ [key]: px } as TextParagraphChange, label)}
        onDelta={(delta) => run({ [`${key}_delta`]: delta } as TextParagraphChange, label)}
        onInvalid={() => onError(t("inspector.error.paragraphPx"))}
      />
    </div>
  );
  return (
    <details className="lh-surface-more" open={open} onToggle={(event) => setOpen(event.currentTarget.open)} data-text-paragraph-more="true">
      <summary>{t("inspector.paragraph")}</summary>
      <div className="lh-inspector-rows">
        <TextListFields nodes={nodes} disabled={disabled} run={run} onError={onError} />
        <IconChoice
          label={verticalLabel}
          value={vertical === "mixed" ? null : vertical}
          mixed={t("multi.mixed")}
          disabled={disabled}
          onChange={(next) => run({ vertical_align: next === "top" ? null : next }, verticalLabel)}
          items={[
            { value: "top", label: t("inspector.textVertical.top"), icon: AlignVerticalJustifyStart },
            { value: "middle", label: t("inspector.textVertical.middle"), icon: AlignVerticalJustifyCenter },
            { value: "bottom", label: t("inspector.textVertical.bottom"), icon: AlignVerticalJustifyEnd },
          ]}
        />
        <div className="lh-inspector-grid">
          {number("paragraph_spacing", spacing, t("inspector.paragraphSpacing"), SeparatorHorizontal)}
          {number("paragraph_indent", indent, t("inspector.paragraphIndent"), ArrowRightToLine)}
        </div>
        <div className="lh-inspector-grid">
          <div className="lh-inspector-field" data-short="" title={limitLabel}>
            <ListEnd size={14} aria-hidden="true" />
            <NumberField
              id={`${id}-line-limit`}
              label={limitLabel}
              value={typeof limit === "number" && limit > 0 ? limit : null}
              min={0}
              max={MAX_LINE_LIMIT}
              mixedPlaceholder={limit === "mixed" ? t("multi.mixed") : t("inspector.lineLimit.none")}
              disabled={disabled}
              onCommit={(lines) => run({ line_limit: lines }, limitLabel)}
              onDelta={(delta) => run({ line_limit_delta: delta }, limitLabel)}
              onInvalid={() => onError(t("inspector.error.lineLimit"))}
            />
          </div>
          <select
            className="lh-inspector-input"
            aria-label={wrapLabel}
            title={wrapLabel}
            value={wrap}
            disabled={disabled}
            data-mixed={wrap === "mixed" ? "true" : "false"}
            onChange={(event) => {
              const next = event.currentTarget.value;
              run({ wrap: next === "normal" ? null : (next as TextWrap) }, wrapLabel);
            }}
          >
            {wrap === "mixed" ? (
              <option value="mixed" disabled>
                {t("multi.mixed")}
              </option>
            ) : null}
            <option value="normal">{t("inspector.wrap.normal")}</option>
            <option value="balance">{t("inspector.wrap.balance")}</option>
            <option value="pretty">{t("inspector.wrap.pretty")}</option>
          </select>
        </div>
        {lettersWithLanguage ? (
          <label className="lh-inspector-rows">
            <span className="lh-inspector-hint">{languageLabel}</span>
            <select
              className="lh-inspector-input"
              aria-label={languageLabel}
              value={language}
              disabled={disabled}
              data-mixed={language === "mixed" ? "true" : "false"}
              onChange={(event) => {
                const next = event.currentTarget.value;
                run({ language: next === "project" ? null : (next as TextLanguage) }, languageLabel);
              }}
            >
              {language === "mixed" ? (
                <option value="mixed" disabled>
                  {t("multi.mixed")}
                </option>
              ) : null}
              <option value="project">{t("inspector.textLanguage.project")}</option>
              {TEXT_LANGUAGES.map((tag) => (
                <option key={tag} value={tag}>
                  {t(`inspector.textLanguage.${tag}`)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="lh-checkbox">
          <input
            type="checkbox"
            checked={trim === true}
            ref={(box) => {
              if (box) box.indeterminate = trim === "mixed";
            }}
            disabled={disabled}
            onChange={(event) => run({ trim: event.currentTarget.checked }, t("inspector.textTrim"))}
          />
          {t("inspector.textTrim")}
        </label>
      </div>
    </details>
  );
};

/** Font, size, alignment, line height and letter spacing of one text layer or of several at once; every change is one undo step. */
export const TextParagraphFields: React.FC<{
  document: Document;
  pageId: string;
  /** Text layers only. */
  nodes: readonly Node[];
  /** The boxes of the canvas: they say which width range a screen that fills the view is drawn with. */
  sceneNodes?: readonly SceneBox[] | null | undefined;
  disabled: boolean;
  /** Runs the change; `label` names the field for a message. False when it was refused. */
  apply: (built: NodeCommandResult, label: string) => boolean;
  onError: (message: string) => void;
  /** The size of the text, beside the height of its lines. Without it the size of all the layers together. */
  sizeField?: React.ReactNode;
}> = ({ document, pageId, nodes, sceneNodes, disabled, apply, onError, sizeField }) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const align = common(nodes.map((node) => (textJustified(node.text) ? "justify" : (textAlignOf(node.text) ?? "auto"))));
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
      (text?.line_height != null && textLineHeightOf(text) === undefined) ||
      TEXT_LAYOUT_KEYS.some((key) => text?.[key] != null && textLayoutValueError(key, text[key]) !== null),
  );

  const run = (change: TextParagraphChange, label: string): boolean =>
    apply(updateNodesTextCommand({ document, pageId, ids: nodes.map((node) => node.id.value), change, sceneNodes }), label);

  const alignLabel = t("inspector.textAlign");
  const heightLabel = t("inspector.lineHeight");
  const height = fromStyle ?? own;
  const spacingLabel = t("inspector.letterSpacing");
  const spacing = spacingFromStyle ?? ownSpacing;
  const sizeLabel = t("inspector.fontSize");
  const size = common(nodes.map((node) => drawnText(document, node).fontSize));
  // In a width range the value set here counts over the text style and the variables of the layer.
  const range = React.useContext(WidthTextContext);
  const styleLocks = range === null && fromStyle !== null;
  const spacingLocks = range === null && spacingFromStyle !== null;
  const rangeStyled =
    range !== null &&
    nodes.some((node) => {
      const base = range.base(node.id.value) ?? node;
      const bound = (["font_size", "line_height", "letter_spacing"] as const).some((key) => base.token_bindings?.[key]);
      return bound || resolveNodeTypography(document, base, effectiveArtworkTheme(document)) !== null;
    });
  const rangeRuns = range !== null && nodes.some((node) => runsOf(node.text).some((run) => run.font_size !== undefined));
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
              readOnly={styleLocks}
              describedBy={styleLocks ? `${idPrefix}-style` : undefined}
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
            readOnly={styleLocks}
            describedBy={styleLocks ? `${idPrefix}-style` : undefined}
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
            readOnly={spacingLocks}
            describedBy={spacingLocks ? `${idPrefix}-style-spacing` : undefined}
            onCommit={(value) => run({ letter_spacing: value }, spacingLabel)}
            onDelta={(delta) => run({ letter_spacing_delta: delta }, spacingLabel)}
            onInvalid={() => onError(t("inspector.error.letterSpacing"))}
          />
        </div>
      </div>
      <IconChoice
        label={alignLabel}
        value={align === "mixed" ? null : align}
        mixed={t("multi.mixed")}
        disabled={disabled}
        onChange={(next) =>
          run(next === "justify" ? { justify: true } : { align: next === "auto" ? null : next }, alignLabel)
        }
        items={[
          { value: "auto", label: t("inspector.textAlign.auto"), icon: t("inspector.textAlign.auto") },
          { value: "left", label: t("inspector.textAlign.left"), icon: AlignLeft },
          { value: "center", label: t("inspector.textAlign.center"), icon: AlignCenter },
          { value: "right", label: t("inspector.textAlign.right"), icon: AlignRight },
          { value: "justify", label: t("inspector.textAlign.justify"), icon: AlignJustify },
        ]}
      />
      <ParagraphMore key={nodes.map((node) => node.id.value).join(" ")} nodes={nodes} disabled={disabled} run={run} onError={onError} />
      {/* One layer has its letters styled on the canvas. */}
      {nodes.length > 1 ? <TextRunFields document={document} pageId={pageId} nodes={nodes} sceneNodes={sceneNodes} disabled={disabled} apply={apply} onError={onError} /> : null}
      {rangeStyled ? (
        <p className="lh-inspector-hint" data-testid="width-text-style">{t("ranges.text.style", { name: range!.name })}</p>
      ) : null}
      {rangeRuns ? (
        <p className="lh-inspector-hint" data-testid="width-text-runs">{t("ranges.text.runs")}</p>
      ) : null}
      {range !== null ? null : fromStyle !== null ? (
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
      {spacingLocks ? (
        <p id={`${idPrefix}-style-spacing`} className="lh-inspector-hint">
          {t(spaced.length === nodes.length ? "inspector.letterSpacing.fromStyle" : "inspector.letterSpacing.someFromStyle")}
        </p>
      ) : null}
      {unusable ? <p className="lh-inspector-hint">{t("inspector.textParagraphUnusable")}</p> : null}
    </div>
  );
};
