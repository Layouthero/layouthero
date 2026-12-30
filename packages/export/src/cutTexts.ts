// Whether the engine cuts each limited text at the size it has, for `ExportOptions.cutTexts`.
// The engine lays the text out twice alone, at the width of its box in the page: once with its line limit and
// once without. A cut text is shorter with the limit, because the lines past it are dropped.
import { activeRange, MAX_LINE_LIMIT, modesAt, nodeForRange, rangeTextOf, type WidthTextValues, paragraphCount, textAlignOf, textJustified, textLineLimitOf, type Document, type Node } from "@layouthero/core";
import { followsWindow, rangesOf } from "./byWidth";
import { expandInstances } from "./expandInstances";
import { blockSpacing } from "./textBlocks";
import type { CutPlace, ExportOptions } from "./types";

/** The part of the engine the cut knowledge needs: boxes of a document at a width. */
export interface CutEngine {
  projectShapes(document: Document, width: number, height: number): { nodes: ReadonlyArray<{ id: string; width: number; height: number }> };
}

/** The windows a page that follows the window is laid out in, besides the edges of the document's own ranges. */
const WINDOWS = [320, 360, 390, 430, 480, 600, 768, 900, 1024, 1280, 1440, 1920, 2560];

/** What the exporters are told about cut texts: at the size of the design, and in other windows where that matters. */
export function cutTextOptions(document: Document, engine: CutEngine): Pick<ExportOptions, "cutTexts" | "cutWindows" | "cutPlaces"> {
  const expanded = expandInstances(document).document;
  const states = cutStatesOf(expanded, engine);
  const cutTexts = onlyCut(states);
  const cutPlaces: Record<string, CutPlace> = Object.fromEntries(Object.entries(states).filter(([, state]) => state.cut).map(([id, { height, ends }]) => [id, { height, ends }]));
  const pages = expanded.manifest.pages.flatMap((page) => {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const kept = new Map<string, Node>();
    const keep = (node: Node | undefined): void => {
      if (!node) return;
      kept.set(node.id.value, node);
      for (const child of node.children) keep(byId.get(child.value));
    };
    // Only the frames that follow the window and hold a text whose ellipsis a browser places by its own rules.
    const roots = page.ordered_root_ids.filter((id) => {
      const root = byId.get(id.value);
      if (!root || (root.size_mode[0] !== "fill" && rangesOf(expanded, page, root) === null)) return false;
      const holds = (node: Node | undefined): boolean => !!node && ((node.id.value in cutTexts && signDependsOnCut(node)) || node.children.some((child) => holds(byId.get(child.value))));
      return holds(root);
    });
    for (const id of roots) keep(byId.get(id.value));
    return roots.length > 0 ? [{ ...page, ordered_root_ids: roots, nodes: page.nodes.filter((node) => kept.has(node.id.value)) }] : [];
  });
  if (pages.length === 0) return Object.keys(cutTexts).length > 0 ? { cutTexts, cutPlaces } : {};
  const part = { ...expanded, manifest: { ...expanded.manifest, pages } };
  const edges = (expanded.manifest.breakpoints ?? []).flatMap((range) => [range.min_width - 1, range.min_width]).filter((width) => width >= WINDOWS[0]!);
  const cutWindows: Record<string, [number, boolean, CutPlace][]> = {};
  for (const window of [...new Set([...WINDOWS, ...edges])].sort((a, b) => a - b)) {
    for (const [id, { cut, height, ends }] of Object.entries(cutStatesOf(part, engine, window))) (cutWindows[id] ??= []).push([window, cut, { height, ends }]);
  }
  return { cutTexts, cutWindows, cutPlaces };
}

/** The width that picks the range of `node`: that of its main frame, or of the window where it follows it. */
function frameWidth(nodes: readonly Node[], node: Node, window: number | undefined): number {
  let frame = node;
  for (let left = nodes.length; frame.parent_id && left > 0; left -= 1) {
    const parent = nodes.find((other) => other.id.value === frame.parent_id!.value);
    if (!parent) break;
    frame = parent;
  }
  return window !== undefined && followsWindow(frame).size_mode?.[0] === "fill" ? window : frame.geometry.width;
}

/** Blocks and justified lines end otherwise in WebKit; a centred or right-aligned line loses its sign in Chromium. */
const signDependsOnCut = (node: Node): boolean =>
  blockSpacing(node) !== undefined || textJustified(node.text!) || ["center", "right"].includes(textAlignOf(node.text!) ?? "");

/** A cut text, or one the engine drew whole, and where its last line is. */
interface CutState extends CutPlace {
  cut: boolean;
}

const onlyCut = (states: Record<string, CutState>): Record<string, boolean> => Object.fromEntries(Object.entries(states).map(([id, state]) => [id, state.cut]));

/** Space that tells paragraphs apart when a text is measured; more than a line is high. */
const APART = 1000;

/**
 * Cut knowledge for every limited text of the document, by the id the exporter uses for it: its own id on a
 * page, the expanded id inside a component or an instance. Texts the engine cannot lay out are left out, so
 * the exporter keeps the clamp for them. With a `window`, every frame of a page is as wide as
 * it, as in the website that follows the window.
 */
export function cutTextsOf(document: Document, engine: CutEngine, window?: number): Record<string, boolean> {
  return onlyCut(cutStatesOf(document, engine, window));
}

function cutStatesOf(document: Document, engine: CutEngine, window?: number): Record<string, CutState> {
  const expanded = expandInstances(document).document;
  const targets: { node: Node; boxWidth: number; modes: Node["modes"]; sizes?: WidthTextValues }[] = [];
  for (const page of expanded.manifest.pages) {
    // Most pages have no such text: the engine is not asked about them.
    if (page.ordered_root_ids.length === 0 || !page.nodes.some(isLimited)) continue;
    // A text that fills its frame is judged at the width of that frame, so the page is as wide as its widest one.
    const roots = new Set(page.ordered_root_ids.map((id) => id.value));
    const nodes = window === undefined ? page.nodes : page.nodes.map((node) => (roots.has(node.id.value) ? { ...node, ...followsWindow(node), geometry: { ...node.geometry, x: 0 } } : node));
    const width = window ?? Math.max(1, ...nodes.filter((node) => roots.has(node.id.value)).map((node) => node.geometry.width));
    let scene: ReturnType<CutEngine["projectShapes"]>;
    try {
      scene = engine.projectShapes({ ...expanded, manifest: { ...expanded.manifest, pages: [{ ...page, nodes }] } }, width, Math.round((width * 9) / 16));
    } catch {
      continue;
    }
    const byId = new Map(scene.nodes.map((node) => [node.id, node]));
    for (const node of page.nodes) {
      if (!isLimited(node)) continue;
      const boxWidth = byId.get(node.id.value)?.width ?? node.geometry.width;
      // Alone, the text has nothing above it that names a mode, so it names the ones in force at its place.
      // The sizes of the range the frame of the text is in at this width.
      const range = activeRange(expanded.manifest.breakpoints, frameWidth(page.nodes, node, window))?.id.value;
      const sizes = rangeTextOf(nodeForRange(node, range));
      if (boxWidth > 0) targets.push({ node: nodeForRange(node, range), boxWidth, modes: modesAt(expanded, node), ...(sizes ? { sizes } : {}) });
    }
  }
  if (targets.length === 0) return {};
  const alone = ({ node, boxWidth, modes, sizes }: (typeof targets)[number], id: string, limited: boolean, more: Record<string, unknown> = {}): Node => {
    const { placement: _placement, grid_span: _gridSpan, width_overrides: _widthOverrides, modes: _modes, ...rest } = node;
    // Its lines from the first to the last: neither a trim nor a place in a higher box.
    const { line_limit, trim: _trim, vertical_align: _verticalAlign, ...body } = node.text! as NonNullable<Node["text"]> & Record<string, unknown>;
    const text = { ...body, ...(limited ? { line_limit } : {}), ...more };
    return {
      ...rest,
      ...(modes && Object.keys(modes).length > 0 ? { modes: { ...modes } } : {}),
      id: { value: id },
      parent_id: null,
      children: [],
      text,
      // A range that covers every width, so that the engine puts these sizes over the text style too.
      ...(sizes ? { width_overrides: [{ range_ids: [{ value: "cut-range" }], set: { text: sizes } }] } : {}),
      size_mode: ["fixed", "hug"],
      min: [0, 0],
      max: [1_000_000, 1_000_000],
      geometry: { x: 0, y: 0, width: boxWidth, height: 1, rotation: 0 },
    } as Node;
  };
  const nodes = targets.flatMap((target, index) => [
    alone(target, `cut-${index}-limited`, true),
    alone(target, `cut-${index}-full`, false),
    // With the paragraphs far apart, one line more is much higher only when it begins a paragraph.
    ...(severalJustified(target.node)
      ? [0, 1].map((more) =>
          alone(target, `cut-${index}-apart-${more}`, true, { paragraph_spacing: APART, list_spacing: APART, line_limit: textLineLimitOf(target.node.text!)! + more }),
        )
      : []),
  ]);
  const firstPage = expanded.manifest.pages[0]!;
  let scene: ReturnType<CutEngine["projectShapes"]>;
  try {
    scene = engine.projectShapes(
      {
        ...expanded,
        manifest: {
          ...expanded.manifest,
          breakpoints: [{ id: { value: "cut-range" }, name: "cut", min_width: 0, max_width: null }],
          pages: [{ id: firstPage.id, name: "cut-measure", nodes, ordered_root_ids: nodes.map((node) => node.id) }],
        },
      },
      Math.max(1, ...targets.map((target) => target.boxWidth)),
      1,
    );
  } catch {
    return {};
  }
  const byId = new Map(scene.nodes.map((node) => [node.id, node]));
  const out: Record<string, CutState> = {};
  targets.forEach((target, index) => {
    const limited = byId.get(`cut-${index}-limited`)?.height;
    const full = byId.get(`cut-${index}-full`)?.height;
    if (limited === undefined || full === undefined) return;
    const [last, next] = [0, 1].map((more) => byId.get(`cut-${index}-apart-${more}`)?.height);
    out[target.node.id.value] = { cut: full > limited + 0.5, height: limited, ends: last !== undefined && next !== undefined && next - last >= APART };
  });
  return out;
}

/** A justified text of more than one paragraph: its last drawn line is not justified when it ends one. */
const severalJustified = (node: Node): boolean => textJustified(node.text!) && paragraphCount(node.text!.characters) > 1 && textLineLimitOf(node.text!)! < MAX_LINE_LIMIT;

/** A text that is drawn and has a line limit. */
const isLimited = (node: Node): boolean => !!node.text && node.visible && textLineLimitOf(node.text) !== undefined;
