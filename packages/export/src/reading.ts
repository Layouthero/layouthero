// What exported code says to a screen reader (`export.reading.1`). The writers know the element a layer
// ends up as; this says which attributes it takes. Descriptions of private layers never get this far:
// `expandInstances` takes them out.
import type { Node } from "@layouthero/core";
import type { ExportDiagnostic } from "./types";

export interface Spoken {
  /** A box that stands for a picture. */
  role?: "img";
  label?: string;
  hidden?: true;
  selected?: true;
}

/** Elements that are read with a name of their own; on a plain box or paragraph a name is not read. */
const NAMED: ReadonlySet<string> = new Set([
  "button", "a", "nav", "main", "header", "footer", "aside", "section", "article", "form", "figure", "ul", "ol", "li",
  "h1", "h2", "h3", "h4", "h5", "h6", "blockquote",
]);

export interface SpokenPlace {
  /** The element the layer is written as, and its role. */
  tag: string;
  role: string | undefined;
  /** Whether words, controls or described pictures stand in the layer, which a picture would hide. */
  content: () => boolean;
}

export function spokenOf(node: Node, place: SpokenPlace, diagnostics: ExportDiagnostic[]): Spoken {
  const record = node.accessibility;
  if (!record) return {};
  const report = (ruleId: string, message: string) =>
    diagnostics.push({ ruleId, severity: "warning", nodeId: node.id, message: `Layer ${node.id.value}: ${message}` });
  const control = place.tag === "button" || place.tag === "a";
  const named = NAMED.has(place.tag) || place.role !== undefined;
  let content: boolean | undefined;
  const picture = () => !(content ??= place.content());
  if (record.decorative) {
    if (!control && picture()) return { hidden: true };
    report("A11Y_DECORATIVE_IGNORED", "a control, or a box with words, controls or described pictures, cannot be hidden from a screen reader, so it is read.");
  }
  const out: Spoken = {};
  if (record.selected) {
    if (place.role === "tab") out.selected = true;
    else report("A11Y_SELECTED_IGNORED", "only a tab can be the chosen one, so this is not written.");
  }
  if (named) {
    const name = record.label ?? record.alt;
    if (name !== undefined) out.label = name;
  } else if (record.alt !== undefined || record.label !== undefined) {
    if (picture()) {
      out.role = "img";
      out.label = record.alt ?? record.label;
    } else {
      report("A11Y_NAME_IGNORED", "a screen reader does not read a name on a plain box or paragraph with words, controls or described pictures in it, so the label and alt text are left out.");
    }
  }
  return out;
}

/** The name a picture gives what holds it; a decorative one gives none. */
export function spokenName(node: Node): string | undefined {
  const record = node.accessibility;
  return record && !record.decorative ? (record.alt ?? record.label) : undefined;
}
