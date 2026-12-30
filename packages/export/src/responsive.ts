// Per-width overrides (`layout.width-overrides.1`) as range media queries: one
// `@media (min <= width < max)` block per range, holding only what differs from the base rules.
//
// The engine keys a range off the ROOT frame's width, CSS off the viewport; the two are equal for a
// root that fills the viewport. Any other root is exported with its base values and a warning.
import { breakpointGaps, nodeForRange, type Document, type Node } from "@layouthero/core";
import { asksMainFrame, keepsSpace } from "./layoutCss";
import { pageClass } from "./pages";
import type { ExportDiagnostic } from "./types";

/** Final declaration of each property of one node, keyed by CSS property name. */
export type StyleOf = (node: Node, parent: Node | null, diags: ExportDiagnostic[], frame?: Node) => Map<string, string>;

export interface ResponsiveCss {
  /** Empty when nothing is exported per width. */
  css: string;
  diagnostics: ExportDiagnostic[];
  /** Nodes with no box in the base that a range shows or keeps space for: they must not get the `!important` hidden class. */
  shownByRange: Set<string>;
}

/** Whether the page has a box for a layer: it is drawn, or hidden with its space kept. */
const hasBox = (node: Node): boolean => node.visible || keepsSpace(node);

const px = (value: number): string => `${Number(value.toFixed(4))}px`;

export function mediaQuery(min: number, max: number | null): string {
  return max === null ? `(width >= ${px(min)})` : `(${px(min)} <= width < ${px(max)})`;
}

/** The declarations of a range: what `after` says otherwise than `before`. */
function changed(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>, important: boolean): string[] {
  const suffix = important ? " !important" : "";
  // Removals first: reverting a shorthand (gap, padding) must not undo a longhand set below.
  const lines = [...before.keys()].filter((k) => !after.has(k)).map((k) => `    ${k}: revert${suffix};`);
  for (const [property, value] of after) {
    if (before.get(property) !== value) lines.push(`    ${property}: ${value}${suffix};`);
  }
  return lines;
}

interface Entry {
  node: Node;
  parent: Node | null;
}

function tree(byId: ReadonlyMap<string, Node>, root: Node, parent: Node | null, out: Entry[]): Entry[] {
  out.push({ node: root, parent });
  for (const childId of root.children) {
    const child = byId.get(childId.value);
    if (child) tree(byId, child, root, out);
  }
  return out;
}

/**
 * The layer as a range draws it. Its words are those of the page, which also holds how their case is written;
 * a layer at the page's own level stays where the page puts it.
 */
function drawnIn({ node, parent }: Entry, byLayer: ReadonlyMap<string, Node> | undefined): Node {
  const other = byLayer?.get(node.id.value);
  if (!other) return node;
  return { ...other, text: node.text, geometry: parent ? other.geometry : { ...other.geometry, x: node.geometry.x, y: node.geometry.y } };
}

/** Rules of the elements inside a node that change with its sizes, by selector. */
export type PartsOf = (node: Node) => Map<string, Map<string, string>>;

/**
 * @param selector class selector of a node's rule.
 * @param important true when the base declarations are inline styles (React).
 * @param partsOf the elements inside a node, when a range can change them as well.
 */
export function responsiveCss(
  document: Document,
  styleOf: StyleOf,
  selector: (node: Node) => string,
  important: boolean,
  partsOf?: PartsOf,
  /** By range and layer id: a layer that the range draws as another variant (`components.width-variant.1`). */
  alternatives?: ReadonlyMap<string, ReadonlyMap<string, Node>>,
): ResponsiveCss {
  const out: ResponsiveCss = { css: "", diagnostics: [], shownByRange: new Set() };
  const ranges = document.manifest.breakpoints ?? [];
  if (ranges.length === 0) return out;

  const trees: Entry[][] = [];
  const boxes = new Set<string>();
  for (const [index, page] of document.manifest.pages.entries()) {
    const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
    for (const rootId of page.ordered_root_ids) {
      const root = byId.get(rootId.value);
      if (!root) continue;
      const entries = tree(byId, root, null, []);
      const switches = (e: Entry) => [...(alternatives?.values() ?? [])].some((byLayer) => byLayer.has(e.node.id.value));
      if (!entries.some((e) => (e.node.width_overrides?.length ?? 0) > 0 || switches(e))) continue;
      if (root.size_mode[0] !== "fill") {
        out.diagnostics.push({
          ruleId: "WIDTH_OVERRIDES_ROOT_NOT_FILL",
          severity: "warning",
          nodeId: root.id,
          message: `Frame "${root.name}" does not fill the width, so its per-width values are not exported: a media query follows the window, not this frame.`,
          suggestion: "Set the width of the root frame to Fill.",
        });
        continue;
      }
      trees.push(entries);
      boxes.add(`.${pageClass(document, index) ?? "lh-document"}`);
    }
  }
  if (trees.length === 0) return out;

  const gaps = breakpointGaps(ranges);
  if (gaps.length > 0) {
    out.diagnostics.push({
      ruleId: "BREAKPOINT_RANGE_GAP",
      severity: "info",
      message: `No range covers ${gaps.map((g) => (g.to === null ? `${px(g.from)} and wider` : `${px(g.from)} to ${px(g.to)}`)).join(", ")}; base values apply there.`,
    });
  }

  const reported = new Set<string>();
  const blocks: string[] = [];
  for (const range of ranges) {
    const rules: string[] = [];
    for (const entries of trees) {
      const effective = new Map(entries.map((e) => [e.node.id.value, nodeForRange(drawnIn(e, alternatives?.get(range.id.value)), range.id.value)]));
      const root = entries[0]!.node;
      const frame = effective.get(root.id.value)!;
      for (const { node, parent } of entries) {
        const next = effective.get(node.id.value)!;
        const nextParent = parent ? effective.get(parent.id.value)! : null;
        // A percent of the main frame follows what the range does to that frame, however far up it is.
        if (next === node && nextParent === parent && !(frame !== root && asksMainFrame(next))) continue;
        const diags: ExportDiagnostic[] = [];
        const before = styleOf(node, parent, []);
        const after = styleOf(next, nextParent, diags, frame);
        for (const diag of diags) {
          if (diag.ruleId !== "GRID_SPAN_CLAMPED" && diag.ruleId !== "PERCENT_OF_HUG") continue;
          const key = `${diag.ruleId}:${diag.nodeId?.value}:${diag.message}`;
          if (!reported.has(key)) out.diagnostics.push(diag);
          reported.add(key);
        }
        const lines = changed(before, after, important);
        if (lines.length > 0) {
          if (!hasBox(node) && hasBox(next)) out.shownByRange.add(node.id.value);
          rules.push(`  ${selector(node)} {`, ...lines, "  }");
        }
        if (!partsOf || next === node) continue;
        const old = partsOf(node);
        for (const [part, style] of partsOf(next)) {
          const inner = changed(old.get(part) ?? new Map(), style, important);
          if (inner.length > 0) rules.push(`  ${part} {`, ...inner, "  }");
        }
      }
    }
    if (rules.length > 0) {
      blocks.push([`@media ${mediaQuery(range.min_width, range.max_width)} {`, ...rules, "}"].join("\n"));
    }
  }
  // A filling root follows the window, so the document box must too.
  if (blocks.length > 0) out.css = [`${[...boxes].join(", ")} { width: 100%; }`, ...blocks].join("\n") + "\n";
  return out;
}
