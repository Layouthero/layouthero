// Engine messages exist in one language each and in the words of the engine. The UI writes its own
// sentence in both languages here, by rule code. The engine output itself (messages, codes, reports,
// exports) is not changed.
import { exportDiagnosticText } from "./exportMessages.ts";
import type { BriefIssue, LayoutConstraintDiagnostic } from "@layouthero/core";
import type { QualityIssue } from "@layouthero/quality";
import { formatLocaleNumber } from "./format.ts";
import { translate, type Locale, type MessageKey } from "./index.ts";

/** A word that can be a layer id. A plain word such as "frame" is left alone, also when a layer has it as its id. */
const ID_WORD = /[A-Za-z0-9](?:[\w.:-]*[A-Za-z0-9])?/g;

/** An engine message with the ids of known layers replaced by their names. Imported files have ids of any form. */
export function namesInText(text: string, name: (id: string) => string | undefined): string {
  return text.replace(ID_WORD, (word) => (/[-_\d]/.test(word) ? name(word) || word : word));
}

const numbersIn = (text: string) => text.match(/\d+(?:\.\d+)?/g) ?? [];

/** Layout diagnostics of the inspector and the audit, by code; a code this app does not know keeps the engine's text. */
export function layoutDiagnosticText(diag: Pick<LayoutConstraintDiagnostic, "code" | "message">, locale: Locale): string {
  const [a = "", b = "", c = "", d = ""] = numbersIn(diag.message).map((value) => formatLocaleNumber(Number(value), locale));
  const t = (key: MessageKey, params?: Record<string, string>) => translate(locale, key, params);
  switch (diag.code) {
    case "INVALID_CONSTRAINT":
      return t("layoutDiag.invalidConstraint", { minW: a, minH: b, maxW: c, maxH: d });
    case "GRID_SPAN_IGNORED":
      return t("layoutDiag.spanIgnored", { span: a });
    case "GRID_SPAN_CLAMPED":
      return t("layoutDiag.spanClamped", { span: a, columns: b });
    case "GRID_CELL_IGNORED":
      return t("layoutDiag.cellIgnored");
    case "GRID_CELL_FLOWS":
      return t("layoutDiag.cellFlows", { column: a, columns: b });
    case "GRID_ORDER_DIFFERS": {
      // The engine names the grid and the first two layers seen out of order, in that order. The names may
      // themselves carry quotes, so the anchors of the sentence do the splitting, greedily.
      const match = /^The layers of “(.*)” are seen in another order than they are read\. “(.*)” is seen before “(.*)”\.$/.exec(diag.message);
      return match ? t("layoutDiag.gridOrder", { grid: match[1]!, before: match[2]!, after: match[3]! }) : diag.message;
    }
    // One sentence for the check and the export: the export's forms translate it.
    case "PERCENT_OF_HUG":
      return exportDiagnosticText({ ruleId: diag.code, message: diag.message }, locale, { layer: (id) => id, readable: (text) => text });
    case "FILL_IN_HUG_PARENT": {
      const axis = diag.message.includes("(height)") ? "Height" : "Width";
      return t(diag.message.includes("chain") ? `layoutDiag.fillChain${axis}` : `layoutDiag.fill${axis}`);
    }
    case "PADDING_EXCEEDS_SIZE":
      return t("layoutDiag.padding", { padW: a, padH: b, width: c, height: d });
    case "CHILD_MIN_EXCEEDS_CONTAINER":
      return t("layoutDiag.childMin", { needed: a, max: b });
    case "OVERFLOW_HORIZONTAL":
      return t("layoutDiag.overflowX");
    case "OVERFLOW_VERTICAL":
      return t("layoutDiag.overflowY");
    case "OVERFLOW_BOTH":
      return t("layoutDiag.overflowBoth");
    default:
      return diag.message;
  }
}

/** "req-3" is the file's name for the third requirement; a person reads "#3". Any other id stays as it is. */
export const briefNumber = (id: string): string => /^[a-z]+-(\d+)$/.exec(id)?.[1]?.replace(/^/, "#") ?? id;

export function briefIssueText(issue: BriefIssue, locale: Locale): string {
  return translate(locale, `briefIssue.${issue.code}` as MessageKey, {
    id: issue.entityId ? briefNumber(issue.entityId) : "—",
  });
}

/** The preview widths of a finding, in the two forms the audit writes them. */
const WIDTHS_SUFFIX = / (?:\(|at preview width )(\d[\d., ]*) px\)?(?=\.?$)/;

/**
 * One audit finding in the chosen language, built from the rule code and the finding's data.
 * `readable` swaps layer ids for layer names in the text of a rule this app does not know.
 */
export function findingText(
  issue: QualityIssue,
  locale: Locale,
  names: { layer: (id: string) => string; readable: (text: string) => string },
): string {
  const t = (key: MessageKey, params?: Record<string, string | number>) => translate(locale, key, params);
  const message = issue.message;
  // One finding for all layers of a component; the sentence after the colon is the one a layer on a page gets.
  const inComponent = /^Component "(.*)" \(layers: (\d+)\): (.+)$/s.exec(message);
  if (inComponent) return t("finding.inComponent", { name: inComponent[1]!, layers: inComponent[2]!, text: findingText({ ...issue, message: inComponent[3]! }, locale, names) });
  const nodeIds = issue.nodeIds?.map((id) => id.value) ?? (issue.nodeId ? [issue.nodeId.value] : []);
  const layer = nodeIds[0] ? names.layer(nodeIds[0]) : "—";
  const other = nodeIds[1] ? names.layer(nodeIds[1]) : "—";
  const found = WIDTHS_SUFFIX.exec(message);
  const widths = found ? ` ${t("finding.widths", { widths: found[1]!.replace(/\.$/, "") })}` : "";
  const quoted = /"([^"]*)"/.exec(message)?.[1] ?? "";
  const decimal = (value: string) => (value === "" ? "" : formatLocaleNumber(Number(value), locale));
  switch (issue.ruleId) {
    case "CONTRAST_LOW": {
      const [ratio = "", minimum = ""] = numbersIn(message);
      return t("finding.contrastLow", { layer, ratio: decimal(ratio), minimum: decimal(minimum) });
    }
    case "CONTRAST_MANUAL_REVIEW":
      return t("finding.contrastManual", { layer });
    case "TOKEN_ALIAS_CYCLE":
      return t("finding.tokenCycle", { token: issue.tokenId?.value ?? numbersIn(message)[0] ?? "—" });
    case "TOKEN_UNKNOWN_ALIAS":
      return t("finding.tokenUnknownAlias", { token: /alias (.+)\.$/.exec(message)?.[1] ?? "—" });
    case "TOKEN_UNRESOLVED": {
      if (quoted) {
        const theme = message.includes(" dark theme") ? "finding.theme.dark" : "finding.theme.light";
        const layers = /used by (\d+) layer/.exec(message)?.[1] ?? "0";
        const masters = /and (\d+) component master/.exec(message)?.[1] ?? "0";
        return t("finding.tokenNoValue", { token: quoted, theme: t(theme), layers, masters });
      }
      return t("finding.tokenBinding", { layer, property: /Token binding (\S+)/.exec(message)?.[1] ?? "—" });
    }
    case "MISSING_ASSET":
      return t("finding.missingAsset", { layers: nodeIds.length, layer });
    case "MISSING_FONT":
      return t("finding.missingFont", { font: quoted });
    case "TEXT_OVERLAP":
      return `${t("finding.textOverlap", { layer, other })}${widths}`;
    case "TEXT_CLIPPED": {
      const parent = / beyond parent (.+) bounds \(/.exec(message)?.[1];
      return `${t("finding.textClipped", { layer, other: parent ? names.layer(parent) : "—" })}${widths}`;
    }
    case "TEXT_TOO_LONG": {
      const [, needs = "", has = ""] = / needs (\d+) px of height and its box has (\d+) px/.exec(message) ?? [];
      return `${t("finding.textTooLong", { layer, needs, has })}${widths}`;
    }
    case "TARGET_TOO_SMALL": {
      const [, width = "", height = "", min = ""] = / is ([\d.]+) by ([\d.]+) px; at least (\d+) by/.exec(message) ?? [];
      return `${t("finding.targetTooSmall", { layer, width: decimal(width), height: decimal(height), min })}${widths}`;
    }
    case "COMPONENT_MISSING_STATES":
      return t("finding.missingStates", { count: /missing (\d+)/.exec(message)?.[1] ?? "—" });
    case "CONTROL_NO_FOCUS_STATE":
      return t("finding.noFocusState", { set: /Set '(.*)' has states/.exec(message)?.[1] ?? "—" });
    case "KEYBOARD_PATH_MISSING":
      return t("finding.keyboardName", { layer });
    case "PROTOTYPE_LINK_DANGLING_TARGET":
      return t("finding.linkNowhere", { layer });
    case "COORDINATE_OUT_OF_BOUNDS":
      return t("finding.outOfBounds", { layer, field: message.split(" ")[0] ?? "" });
    case "WIDTH_INVALID":
      return t("finding.sizeInvalid", { layer });
    case "SITE_SEARCH_IMAGE_MISSING":
      return t("finding.siteSearchMissing", { page: /^The social picture of page (.*?) names frame /.exec(message)?.[1] ?? "—" });
    case "SITE_SEARCH_IMAGE_PRIVATE":
      return t("finding.siteSearchPrivate", { page: /^The social picture of page (.*?) is a private layer/.exec(message)?.[1] ?? "—" });
    case "VALUE_NOT_LINKED": {
      const [, label = "", , count = ""] = /^Value (\S+) \((\S+)\) is written by hand in (\d+) place/.exec(message) ?? [];
      return t("finding.valueNotLinked", { label, count });
    }
    default: {
      const bare = found ? message.replace(found[0], "") : message;
      const layout = layoutDiagnosticText({ code: issue.ruleId, message: bare } as LayoutConstraintDiagnostic, locale);
      return layout === bare ? names.readable(message) : `${names.readable(layout)}${widths}`;
    }
  }
}

/** The suggested fix of a finding, in the chosen language. */
export function findingFixText(issue: QualityIssue, locale: Locale): string {
  const description = issue.fix?.description ?? "";
  if (!description) return description;
  const quoted = /"([^"]*)"/.exec(description)?.[1] ?? "";
  const key: MessageKey | null =
    issue.ruleId === "TOKEN_UNRESOLVED" ? (quoted ? "findingFix.tokenValue" : "findingFix.tokenBinding")
    : issue.ruleId === "MISSING_FONT" ? "findingFix.font"
    : issue.ruleId === "MISSING_ASSET" ? "findingFix.asset"
    : issue.ruleId === "TEXT_OVERLAP" ? "findingFix.overlap"
    : issue.ruleId === "TEXT_CLIPPED" ? "findingFix.clipped"
    : issue.ruleId === "TEXT_TOO_LONG" ? "findingFix.textTooLong"
    : issue.ruleId === "TARGET_TOO_SMALL" ? "findingFix.targetTooSmall"
    : issue.ruleId === "COMPONENT_MISSING_STATES" ? "findingFix.states"
    : issue.ruleId === "CONTROL_NO_FOCUS_STATE" ? "findingFix.noFocusState"
    : issue.ruleId === "KEYBOARD_PATH_MISSING" ? "findingFix.keyboard"
    : issue.ruleId === "PROTOTYPE_LINK_DANGLING_TARGET" ? "findingFix.linkNowhere"
    : null;
  return key ? translate(locale, key, { token: quoted, min: /(\d+) by/.exec(description)?.[1] ?? "" }) : description;
}

