/** Moving the chosen layers from the keys. */
import { MAX_COORDINATE, type Document, type Operation, type Page } from "@layouthero/core";
import { formatLocaleNumber } from "../i18n/format.ts";
import { translateNow, type Locale } from "../i18n/index.ts";
import { byId } from "./byId.ts";
import { splitChangeable, withLeftOut } from "./changeable.ts";
import { shiftPlacement } from "./hierarchyCommand.ts";
import { updateNodeCommand } from "./nodeCommand.ts";
import { describeSelectionBlock, selectionBlock, topmostIds } from "./selection.ts";
import { isLaidOut } from "./shownGeometry.ts";
import type { CanvasBatch } from "./types.ts";

/** `batch` is null where nothing changes; `message` then says why. */
export type KeyMoveResult = { batch: CanvasBatch | null; message: string };

const nothing = (message: string): KeyMoveResult => ({ batch: null, message });
/** Steps of 0.1 must not add up to 0.30000000000000004. */
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;

export function nudgeLayers(input: {
  document: Document;
  page: Page;
  selection: readonly string[];
  dx: number;
  dy: number;
  locale: Locale;
}): KeyMoveResult {
  const { document, page, locale } = input;
  const [dx, dy] = [round(input.dx), round(input.dy)];
  // V5-F11: locked and hidden layers stay, the others move, and the message counts them.
  const chosen = topmostIds(page, [...input.selection]);
  const { ids: targets, leftOut: held } = splitChangeable(page, chosen);
  if (targets.length === 0) {
    const block = chosen[0] === undefined ? undefined : selectionBlock(page, chosen[0]);
    return nothing(block && !block.ok ? describeSelectionBlock(page, chosen[0]!, block.reason) : "");
  }
  const operations: Operation[] = [];
  const moved: string[] = [];
  /** Layers whose auto layout gives them their place: an X or Y written there is never read. */
  const laidOut: string[] = [];
  const heldBySlot: string[] = [];
  const nodes = byId(page.nodes);
  const components = byId(document.components);
  for (const id of targets) {
    const node = nodes.get(id)!;
    if (isLaidOut(page, node)) {
      laidOut.push(node.name);
      continue;
    }
    const parent = node.parent_id ? nodes.get(node.parent_id.value) : undefined;
    if (parent?.kind === "instance" && parent.component_ref && !node.placement) {
      const component = components.get(parent.component_ref.value);
      const slot = node.slot !== undefined
        ? component?.slots?.find((item) => item.id === node.slot)
        : component?.slots?.[0];
      const host = slot && component?.nodes.find((item) => item.id.value === slot.node_id.value);
      if (host && host.layout.kind !== "none") {
        heldBySlot.push(node.name);
        continue;
      }
    }
    if (node.placement) {
      // A pinned layer is where its anchors say, so they are what moves, as with a drag.
      const placement = shiftPlacement(node.placement, dx, dy);
      const values = [placement.x, placement.y].flatMap((anchor) => (anchor.kind === "stretch" ? [anchor.start, anchor.end] : [anchor.offset]));
      if (values.some((value) => Math.abs(value) > MAX_COORDINATE)) return nothing(translateNow("cmd.frame.frameGeometryExceedsTheCoordinate"));
      operations.push({ kind: "SetPlacement", id: { value: id }, placement });
    } else {
      const built = updateNodeCommand({
        document,
        pageId: page.id.value,
        id,
        patch: { geometry: { ...node.geometry, x: round(node.geometry.x + dx), y: round(node.geometry.y + dy) } },
      });
      if (!built.ok) return nothing(built.message);
      operations.push(...built.batch.operations);
    }
    moved.push(node.name);
  }

  const leftOut = laidOut.length > 0 ? translateNow("arrange.layoutLeftOut", { count: laidOut.length }) : "";
  const slotNotice = heldBySlot.length ? translateNow("viewport.report.heldBySlot", { name: heldBySlot.join(", ") }) : "";
  if (moved.length === 0) {
    const layoutNotice = chosen.length === 1 && laidOut[0] ? translateNow("viewport.report.heldByLayout", { name: laidOut[0] }) : leftOut;
    return nothing(withLeftOut(locale, [layoutNotice, slotNotice].filter(Boolean).join(" "), held.length));
  }
  const way = [
    ...(dx !== 0 ? [translateNow(dx > 0 ? "viewport.way.right" : "viewport.way.left", { n: formatLocaleNumber(Math.abs(dx), locale) })] : []),
    ...(dy !== 0 ? [translateNow(dy > 0 ? "viewport.way.down" : "viewport.way.up", { n: formatLocaleNumber(Math.abs(dy), locale) })] : []),
  ].join(", ");
  const what =
    moved.length === 1
      ? translateNow("viewport.report.nudged", { name: moved[0]!, way })
      : translateNow("viewport.report.nudgedMany", { count: moved.length, way });
  return { batch: { expected_revision: document.manifest.revision, operations }, message: withLeftOut(locale, [what, leftOut, slotNotice].filter(Boolean).join(" "), held.length) };
}
