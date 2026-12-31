import { layerOpacity, type Document, type Node, type Operation } from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";
import { describeSelectionBlock, selectionBlock } from "./selection.ts";
import { shownPage } from "./drawnRange.ts";
import type { SceneBox } from "./types.ts";

/** A layer's opacity in per cent, as the inspector shows it. */
export const opacityPercent = (node: Node): number => Math.round(layerOpacity(node) * 10000) / 100;

/** One transaction: the same opacity on every layer (`set`), or each moved by `delta` from its own. */
export function opacityCommand(
  document: Document,
  pageId: string,
  ids: readonly string[],
  change: { set: number } | { delta: number },
  sceneNodes?: readonly SceneBox[] | null,
): NodeCommandResult {
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId }) };
  if ("set" in change && !(change.set >= 0 && change.set <= 100)) return { ok: false, message: translateNow("inspector.error.layerOpacity") };
  const operations: Operation[] = [];
  for (const id of new Set(ids)) {
    const node = page.nodes.find((item) => item.id.value === id);
    if (!node) return { ok: false, message: translateNow("cmd.node.nodeIsNotOnThis", { id }) };
    const block = selectionBlock(shownPage(document, page, sceneNodes), id);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, id, block.reason) };
    const percent = "set" in change ? change.set : Math.min(100, Math.max(0, opacityPercent(node) + change.delta));
    if (percent === opacityPercent(node)) continue;
    // `null` and 1 both take the field away.
    const opacity = percent >= 100 ? null : Math.round(percent * 100) / 10000;
    operations.push({ kind: "UpdateNode", id: { value: id }, patch: { opacity } });
  }
  return { ok: true, batch: { expected_revision: document.manifest.revision, operations } };
}
