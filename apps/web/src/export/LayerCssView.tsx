// The CSS rule the export writes for one layer, with its sources and a copy button. Used in Deliver and in the
// Code tab of the inspector.
import * as React from "react";
import type { NodeCssExport } from "@layouthero/export";
import { Button } from "../components/Button";
import { useI18n } from "../i18n/index.ts";
import { colorLines } from "./codeColors.ts";
import { copyText } from "./copyText.ts";

/** Declarations every layer has: they set a browser back to zero or say that nothing limits the size. */
const ORDINARY = new Set([
  "box-sizing: border-box", "margin: 0", "padding: 0", "border: 0", "min-width: 0px", "min-height: 0px",
  "max-width: none", "flex: 0 0 auto", "display: block", "position: relative",
]);

/** The rule without what every layer has, and without a value that a later line of the same rule replaces. */
function essentialCss({ selector, declarations, css }: NodeCssExport): { css: string; left: number } {
  const last = new Map(declarations.map((line, index) => [line.property, index]));
  const own = declarations.filter((line, index) => last.get(line.property) === index && !ORDINARY.has(`${line.property}: ${line.value}`));
  return { css: [`${selector} {`, ...own.map((line) => `  ${line.property}: ${line.value};`), "}"].join("\n"), left: css.split("\n").length - 2 - own.length };
}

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
}> = ({ entry, label, tokenNames, short = false }) => {
  const { t } = useI18n();
  const [status, setStatus] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [whole, setWhole] = React.useState(!short);
  const essential = React.useMemo(() => essentialCss(entry), [entry]);
  const css = whole ? entry.css : essential.css;
  // What was said about the copy is about that text only.
  React.useEffect(() => setStatus(null), [css]);
  const tokens = Array.from(new Set(entry.declarations.flatMap((line) => (line.tokenId ? [tokenNames?.get(line.tokenId) ?? line.tokenId] : []))));
  const lines = React.useMemo(() => colorLines(css, "css"), [css]);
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
      <div className="lh-css-view-head">
        <span aria-hidden="true">CSS</span>
        <Button variant="ghost" size="compact" data-testid="inspect-css-copy" onClick={() => void copy()}>
          {t("deliver.inspect.css.copy")}
        </Button>
      </div>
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
