/**
 * N021: the size of the chosen layers from the keys. Right and down grow, left and up shrink, and the top left
 * corner stays where it is, along the layer's own sides when it is turned. It writes what a handle writes, so a
 * side that hugged or filled becomes fixed. Each chosen layer is resized by itself.
 */
import { boundNode, effectiveArtworkTheme, MAX_COORDINATE, type AxisAnchor, type Document, type Node, type Operation, type Page, type Placement } from "@layouthero/core";
import { formatLocaleNumber } from "../i18n/format.ts";
import { translateNow, type Locale, type MessageKey } from "../i18n/index.ts";
import { leftOutText } from "./changeable.ts";
import type { KeyMoveResult } from "./nudge.ts";
import { releasePercent } from "./percentByHand.ts";
import { canvasEdits } from "./drawnRange.ts";
import { anchorAfter } from "./pinsByHand.ts";
import { sizeOperation } from "./scaleLayers.ts";
import { describeSelectionBlock, selectionBlock, topmostIds } from "./selection.ts";
import { isLaidOut } from "./shownGeometry.ts";
import { turnPoint } from "./turnedBox.ts";
import type { SceneBox } from "./types.ts";

const round = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** Why a side of a layer stayed as it was. */
type Refusal = "component" | "max" | "min";
const SIDE = ["width", "height"] as const;
const REFUSED: Record<Refusal, readonly [MessageKey, MessageKey]> = {
  component: ["resizeKeys.component.width", "resizeKeys.component.height"],
  max: ["resizeKeys.max.width", "resizeKeys.max.height"],
  min: ["resizeKeys.min.width", "resizeKeys.min.height"],
};

const anchorValues = (anchor: AxisAnchor) => (anchor.kind === "stretch" ? [anchor.start, anchor.end] : [anchor.offset]);

interface Sized {
  operations: Operation[];
  width: number;
  height: number;
  /** The sides that hugged or filled before. */
  fixed: (0 | 1)[];
  refusal: { why: Refusal; axis: 0 | 1 } | null;
}

type Box = { width: number; height: number };
type Shown = Box & {
  /** What the two pins of a stretched side leave of the frame: not the size where a minimum or maximum holds it. */
  pins: [number | null, number | null];
};

/** An instance has its component's bounds, and a side that hugs there is the component's to set. */
function sourceOf(document: Document, node: Node): Node | undefined {
  const template = node.kind === "instance" ? document.components?.find((item) => item.id.value === node.component_ref?.value) : undefined;
  return template?.nodes.find((item) => item.id.value === template.root_node_id.value);
}

/** The smallest and largest size that hold for a layer, with the variables that give them. */
export function limitsOf(document: Document, node: Node): Pick<Node, "min" | "max"> {
  const { min, max } = boundNode(document, sourceOf(document, node) ?? node, effectiveArtworkTheme(document));
  return { min, max: [Math.max(max[0], min[0]), Math.max(max[1], min[1])] };
}

function modeOf(node: Node, source: Node | undefined, axis: 0 | 1) {
  const own = node.size_mode[axis];
  const base = source?.size_mode[axis];
  return base === undefined || base === "fill" || own === "fill" ? own : base;
}

/**
 * How large the layer is now. A side set by hand is what the document says, also before its new picture is there:
 * else a second press would start from the old size. A side between two pins is what they leave of the frame. Only
 * a side that hugs, fills or is a percent is read from the picture.
 */
function sizeNow(document: Document, page: Page, node: Node, scene: ReadonlyMap<string, Box>): Shown {
  const source = sourceOf(document, node);
  const bounds = limitsOf(document, node);
  const parent = node.parent_id ? page.nodes.find((item) => item.id.value === node.parent_id!.value) : undefined;
  const pins: Shown["pins"] = [null, null];
  const side = (axis: 0 | 1): number => {
    const name = SIDE[axis];
    const within = (value: number) => Math.min(Math.max(value, bounds.min[axis]), bounds.max[axis]);
    const anchor = node.placement?.[axis === 0 ? "x" : "y"];
    if (anchor?.kind === "stretch" && parent) {
      const left = (scene.get(parent.id.value) ?? parent.geometry)[name] - anchor.start - anchor.end;
      pins[axis] = left;
      return within(left);
    }
    const percent = node.size_rel?.[name] && parent && !node.placement;
    if (!percent && modeOf(node, source, axis) === "fixed" && node.geometry[name] > 0) return within(node.geometry[name]);
    return (scene.get(node.id.value) ?? node.geometry)[name];
  };
  return { width: side(0), height: side(1), pins };
}

function sized(document: Document, page: Page, node: Node, shown: Shown, delta: readonly [number, number]): Sized {
  const source = sourceOf(document, node);
  const before = [round(shown.width), round(shown.height)] as const;
  const after: [number, number] = [before[0], before[1]];
  const fixed: (0 | 1)[] = [];
  const bounds = limitsOf(document, node);
  let refusal: Sized["refusal"] = null;
  for (const axis of [0, 1] as const) {
    const by = delta[axis];
    if (by === 0) continue;
    const base = source?.size_mode[axis];
    if (base === "hug") {
      refusal ??= { why: "component", axis };
      continue;
    }
    const next = round(Math.min(Math.max(before[axis] + by, bounds.min[axis], 1), bounds.max[axis]));
    // A side already at a limit, or under 1 px like that of a line, does not change the wrong way.
    if (by > 0 ? next <= before[axis] : next >= before[axis]) {
      refusal ??= { why: by > 0 ? "max" : "min", axis };
      continue;
    }
    after[axis] = next;
    const mode = modeOf(node, source, axis);
    // A side stretched between two anchors stays stretched.
    const stretched = node.placement?.[axis === 0 ? "x" : "y"].kind === "stretch";
    if (mode !== "fixed" && !stretched) fixed.push(axis);
  }
  const grown = [round(after[0] - before[0]), round(after[1] - before[1])] as const;
  if (grown[0] === 0 && grown[1] === 0) return { operations: [], width: before[0], height: before[1], fixed, refusal };

  // Where the box's left and top go so that the turned top left corner does not move.
  const turned = turnPoint({ x: grown[0] / 2, y: grown[1] / 2 }, { x: 0, y: 0 }, node.geometry.rotation);
  const shift = { x: round(turned.x - grown[0] / 2), y: round(turned.y - grown[1] / 2) };
  // Pinned and laid out layers are not where X and Y say, so those stay.
  const moves = !node.placement && !isLaidOut(page, node);
  const edit = sizeOperation(node, shown, {
    x: moves ? round(node.geometry.x + shift.x) : node.geometry.x,
    y: moves ? round(node.geometry.y + shift.y) : node.geometry.y,
    width: after[0],
    height: after[1],
  });
  const operations: Operation[] = [];
  const release = node.parent_id && !node.placement ? releasePercent(node, SIDE.filter((_, axis) => after[axis as 0 | 1] !== before[axis as 0 | 1])) : null;
  if (release) operations.push(release);
  if (edit?.kind === "UpdateNode" && node.placement) {
    // A stretched side is still as large as its anchors say: it must keep filling.
    const mode = edit.patch.size_mode;
    const kept = mode && ([node.placement.x.kind === "stretch" ? "fill" : mode[0], node.placement.y.kind === "stretch" ? "fill" : mode[1]] as Node["size_mode"]);
    const { size_mode: _mode, ...rest } = edit.patch;
    const changed = kept && (kept[0] !== node.size_mode[0] || kept[1] !== node.size_mode[1]);
    operations.push({ ...edit, patch: { ...rest, ...(changed ? { size_mode: kept } : {}) } });
  } else if (edit) {
    operations.push(edit);
  }
  if (node.placement) {
    // The pins of a side held at a limit leave more or less than it shows: they are set to leave what it gets.
    const pinned = ([0, 1] as const).map((axis) => (grown[axis] === 0 || shown.pins[axis] === null ? grown[axis] : round(after[axis] - shown.pins[axis]!)));
    const placement: Placement = { x: anchorAfter(node.placement.x, shift.x, pinned[0]!), y: anchorAfter(node.placement.y, shift.y, pinned[1]!) };
    if (JSON.stringify(placement) !== JSON.stringify(node.placement)) operations.push({ kind: "SetPlacement", id: node.id, placement });
  }
  return { operations, width: after[0], height: after[1], fixed, refusal };
}

export function resizeLayers(input: {
  document: Document;
  page: Page;
  sceneNodes: readonly SceneBox[] | null;
  selection: readonly string[];
  dw: number;
  dh: number;
  locale: Locale;
  chosenRangeId?: string | null;
}): KeyMoveResult {
  const { document, dw, dh, locale } = input;
  const { page, send } = canvasEdits(document, input.page, input.sceneNodes, input.chosenRangeId);
  const scene = new Map((input.sceneNodes ?? []).map((box) => [box.id, box]));
  const targets = topmostIds(page, [...input.selection]);
  const operations: Operation[] = [];
  const done: { name: string; size: Sized }[] = [];
  const refused: { name: string; size: Sized }[] = [];
  let blocked = "";
  let blockedCount = 0;
  for (const id of targets) {
    const block = selectionBlock(page, id);
    if (!block.ok) {
      blocked ||= describeSelectionBlock(page, id, block.reason);
      blockedCount += 1;
      continue;
    }
    const node = page.nodes.find((item) => item.id.value === id)!;
    const size = sized(document, page, node, sizeNow(document, page, node, scene), [round(dw), round(dh)]);
    const values = size.operations.flatMap((op) => (op.kind === "SetPlacement" && op.placement ? [...anchorValues(op.placement.x), ...anchorValues(op.placement.y)] : []));
    if (values.some((value) => Math.abs(value) > MAX_COORDINATE)) return { batch: null, message: translateNow("cmd.frame.frameGeometryExceedsTheCoordinate") };
    operations.push(...size.operations);
    (size.operations.length > 0 ? done : refused).push({ name: node.name, size });
  }

  const leftOut = blockedCount > 0 ? leftOutText(locale, blockedCount) : "";
  const refusal = (item: (typeof refused)[number]) =>
    item.size.refusal ? translateNow(REFUSED[item.size.refusal.why][item.size.refusal.axis], { name: item.name }) : "";
  if (done.length === 0) {
    const why = targets.length === 1 ? blocked || (refused[0] ? refusal(refused[0]) : "") : "";
    return { batch: null, message: why || [refused.length > 0 ? translateNow("resizeKeys.refused", { count: refused.length }) : "", leftOut].filter(Boolean).join(" ") };
  }

  const parts: string[] = [];
  if (done.length === 1) {
    const { name, size } = done[0]!;
    parts.push(translateNow("resizeKeys.one", { name, width: formatLocaleNumber(size.width, locale), height: formatLocaleNumber(size.height, locale) }));
    for (const axis of size.fixed) parts.push(translateNow(SIDE[axis] === "width" ? "resizeKeys.fixedWidth" : "resizeKeys.fixedHeight"));
    // One layer can have one side refused and the other changed, when both keys were held.
    if (size.refusal) parts.push(refusal(done[0]!));
  } else {
    parts.push(translateNow("resizeKeys.many", { count: done.length }));
    const fixed = done.filter((item) => item.size.fixed.length > 0).length;
    if (fixed > 0) parts.push(translateNow("resizeKeys.fixedCount", { count: fixed }));
  }
  if (refused.length > 0) parts.push(translateNow("resizeKeys.refused", { count: refused.length }));
  if (leftOut) parts.push(leftOut);
  return { batch: { expected_revision: document.manifest.revision, operations: send(operations) }, message: parts.join(" ") };
}
