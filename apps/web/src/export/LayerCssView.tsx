// The CSS rule the export writes for one layer, with its sources and a copy button. Used in Deliver and in the
// Code tab of the inspector.
import * as React from "react";
import type { NodeCssExport } from "@layouthero/export";
import { Button } from "../components/Button";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { colorLines } from "./codeColors.ts";
import { copyText } from "./copyText.ts";
import { CodeUnitsControls } from "./CodeUnitsControls.tsx";
import { layerValues, ORDINARY_CSS } from "./layerValues.ts";
import { codeColorLabel, cssSafeCodeUnits, DEFAULT_CODE_UNITS, rewriteCssText } from "../canvas/codeUnits.ts";
import { useCodeUnits } from "../preferences.ts";

/** The rule without what every layer has, and without a value that a later line of the same rule replaces. */
function essentialCss({ selector, declarations, css }: NodeCssExport): { css: string; left: number } {
  const last = new Map(declarations.map((line, index) => [line.property, index]));
  const own = declarations.filter((line, index) => last.get(line.property) === index && !ORDINARY_CSS.has(`${line.property}: ${line.value}`));
  return { css: [`${selector} {`, ...own.map((line) => `  ${line.property}: ${line.value};`), "}"].join("\n"), left: css.split("\n").length - 2 - own.length };
}

/** A name that a person reads for a declaration, in the words of the inspector; a rarer one keeps its CSS name. */
const VALUE_NAME_KEYS: Record<string, MessageKey> = {
  color: "review.fix.prop.text_color",
  background: "picture.background",
  "background-color": "picture.background",
  width: "inspector.width",
  height: "inspector.height",
  "font-size": "inspector.fontSize",
  "line-height": "inspector.lineHeight",
  "letter-spacing": "inspector.letterSpacing",
  gap: "inspector.gap",
  padding: "inspector.padding",
  margin: "inspector.grid.margin",
  "border-radius": "surface.corners",
  "border-top-left-radius": "surface.corners",
  "border-top-right-radius": "surface.corners",
  "border-bottom-right-radius": "surface.corners",
  "border-bottom-left-radius": "surface.corners",
  "border-width": "surface.strokes.heading",
  "border-color": "surface.strokes.heading",
  border: "surface.strokes.heading",
  "box-shadow": "deliver.code.values.shadow",
  left: "deliver.code.values.left",
  right: "deliver.code.values.right",
  top: "deliver.code.values.top",
  bottom: "deliver.code.values.bottom",
};
const valueName = (t: (key: MessageKey) => string, property: string): string =>
  VALUE_NAME_KEYS[property] ? t(VALUE_NAME_KEYS[property]!) : property;

/** A word with a hyphen goes to the next line whole: "sans-serif" cut after its hyphen reads as two values. */
const wholeWords = (text: string): React.ReactNode =>
  text.split(/([^\s,;:()"']+-[^\s,;:()"']+)/).map((piece, index) => (index % 2 === 1 ? <span key={index} className="lh-code-word">{piece}</span> : piece));

export const LayerCssView: React.FC<{
  entry: NodeCssExport;
  label: string;
  /** Names of the tokens; without them their ids are listed. */
  tokenNames?: ReadonlyMap<string, string>;
  /** Starts with what is special about this layer; the whole rule is one press away. */
  short?: boolean;
  /** Shows the choice of colours and units here, where no code view above it has one. */
  controls?: boolean;
}> = ({ entry, label, tokenNames, short = false, controls = false }) => {
  const { t } = useI18n();
  const units = useCodeUnits();
  const cssUnits = cssSafeCodeUnits(units);
  const unitsChanged = units.color !== DEFAULT_CODE_UNITS.color || units.unit !== DEFAULT_CODE_UNITS.unit || units.scale !== DEFAULT_CODE_UNITS.scale;
  const cssClamped = units.color !== cssUnits.color || units.unit !== cssUnits.unit;
  const [status, setStatus] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [whole, setWhole] = React.useState(!short);
  const essential = React.useMemo(() => essentialCss(entry), [entry]);
  // A single layer's CSS is a CSS block too: only what CSS knows, and the copy takes the shown text.
  const css = rewriteCssText(whole ? entry.css : essential.css, cssUnits);
  // What was said about the copy is about that text only.
  React.useEffect(() => setStatus(null), [css]);
  const tokens = Array.from(new Set(entry.declarations.flatMap((line) => (line.tokenId ? [tokenNames?.get(line.tokenId) ?? line.tokenId] : []))));
  const lines = React.useMemo(() => colorLines(css, "css"), [css]);
  // The list follows the full choice, not the CSS clamp: a SwiftUI colour or
  // a dp length is exactly what the CSS block cannot show.
  const values = React.useMemo(() => layerValues(entry.declarations, units), [entry, units]);
  const copyValue = async (value: string) => {
    const ok = await copyText(value);
    setStatus(
      ok
        ? { ok: true, text: t("deliver.code.values.copied", { value }) }
        : { ok: false, text: t("deliver.code.values.copyFailed") },
    );
  };
  const copy = async () => {
    const ok = await copyText(css);
    setStatus(
      ok
        ? { ok: true, text: t("deliver.inspect.css.copied", { name: label }) }
        : { ok: false, text: t("deliver.inspect.css.copyFailed") },
    );
  };
  return (
    <div className="lh-css-view">
      {controls ? <CodeUnitsControls testIdPrefix="inspect-css" /> : null}
      <div className="lh-css-view-head">
        <span aria-hidden="true">CSS</span>
        <Button variant="ghost" size="compact" data-testid="inspect-css-copy" onClick={() => void copy()}>
          {t("deliver.inspect.css.copy")}
        </Button>
      </div>
      {unitsChanged ? (
        <p className="lh-hint lh-code-meta" data-testid="inspect-css-showing">
          {units.scale !== 1
            ? t("deliver.code.showingScale", { color: codeColorLabel(units.color), unit: units.unit, scale: units.scale })
            : t("deliver.code.showing", { color: codeColorLabel(units.color), unit: units.unit })}
          {cssClamped ? ` ${t("deliver.code.cssOnly")}` : ""}
        </p>
      ) : null}
      <pre
        className="lh-code lh-inspect-css-code"
        tabIndex={0}
        role="region"
        aria-label={t("deliver.inspect.css.regionAria", { name: label })}
        data-testid="inspect-css-code"
      >
        <code>
          {lines.map((parts, index) => (
            <React.Fragment key={index}>
              {index > 0 ? "\n" : null}
              {parts.map((part, at) => (part.color ? <span key={at} data-color={part.color}>{wholeWords(part.text)}</span> : <React.Fragment key={at}>{wholeWords(part.text)}</React.Fragment>))}
            </React.Fragment>
          ))}
        </code>
      </pre>
      {values.length > 0 ? (
        <section className="lh-values" data-testid="inspect-css-values" aria-labelledby="inspect-css-values-heading">
          <h4 id="inspect-css-values-heading" className="lh-values-heading">{t("deliver.code.values.title")}</h4>
          <ul className="lh-values-list">
            {values.map((row) => {
              const name = valueName(t, row.property);
              return (
                <li key={row.property} className="lh-value-row" data-testid={`inspect-css-value-${row.property}`}>
                  <span className="lh-value-name">{name}</span>
                  <span className="lh-value-what">
                    <span className="lh-value-text">{row.value}</span>
                    {row.tokenId ? <span className="lh-value-token">{tokenNames?.get(row.tokenId) ?? row.tokenId}</span> : null}
                  </span>
                  <Button
                    variant="ghost"
                    size="compact"
                    className="lh-value-copy"
                    data-testid={`inspect-css-value-copy-${row.property}`}
                    aria-label={t("deliver.code.values.copy", { name })}
                    onClick={() => void copyValue(row.value)}
                  >
                    {t("command.copy")}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {short && essential.left > 0 ? (
        <button type="button" className="lh-link-button lh-css-view-more" aria-expanded={whole} data-testid="inspect-css-whole" onClick={() => setWhole(!whole)}>
          {whole ? t("deliver.inspect.css.less") : t("deliver.inspect.css.whole", { count: essential.left })}
        </button>
      ) : null}
      {short && tokens.length === 0 ? null : (
        <p className="lh-hint lh-code-meta" data-testid="inspect-css-source">
          {short ? null : t("deliver.inspect.css.sourceLayer")}
          {!short && tokens.length > 0 ? " · " : ""}
          {tokens.length > 0 ? t("deliver.inspect.css.sourceTokens", { tokens: tokens.join(", ") }) : ""}
        </p>
      )}
      <p
        className={status && !status.ok ? "lh-inspector-status lh-inspector-status--error" : "lh-hint lh-code-meta"}
        role="status"
        aria-live="polite"
        data-testid="inspect-css-status"
      >
        {status?.text ?? ""}
      </p>
    </div>
  );
};
