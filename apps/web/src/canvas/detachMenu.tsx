// 0.3.6 (C029): detaching one instance, several, or everything inside, from the layer menu and the
// inspector. The count is taken as the layers are drawn: a swap chooses its component, and a filled
// slot hides its example content.
import { chosenComponentId, levelValues, slotPlacement, type Component, type Document, type Node } from "@layouthero/core";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import type { CanvasBatch } from "./types.ts";
import { describeSelectionBlock, selectionBlock } from "./selection.ts";

const pageOf = (document: Document, pageId: string) => document.manifest.pages.find((page) => page.id.value === pageId);

/** The selected instances, in selection order. An instance inside another selected one is one target. */
export function detachTargets(document: Document, pageId: string, nodeIds: readonly string[]): Node[] {
  const page = pageOf(document, pageId);
  if (!page) return [];
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const selected = new Set(nodeIds);
  return nodeIds.flatMap((id) => {
    const node = byId.get(id);
    if (!node || node.kind !== "instance") return [];
    let parent = node.parent_id;
    while (parent) {
      const ancestor = byId.get(parent.value);
      if (!ancestor) break;
      if (ancestor.kind === "instance" && selected.has(ancestor.id.value)) return [];
      parent = ancestor.parent_id;
    }
    return [node];
  });
}

/** How many instances stop following when the targets detach, everything inside included when `deep`. */
export function countDetachInstances(document: Document, pageId: string, nodeIds: readonly string[], deep: boolean): number {
  const targets = detachTargets(document, pageId, nodeIds);
  if (!deep) return targets.length;
  const page = pageOf(document, pageId);
  if (!page) return targets.length;
  const layers = new Map(page.nodes.map((node) => [node.id.value, node]));
  const components = new Map(document.components.map((component) => [component.id.value, component]));
  const childrenOf = (node: Node, lookup: ReadonlyMap<string, Node>) => node.children.flatMap((child) => lookup.get(child.value) ?? []);
  /** Instances inside a component's layers, as drawn under `values`; `content` only decides what is hidden. */
  const templateCount = (component: Component, values: Record<string, unknown>, content: readonly Node[], open: Set<string>): number => {
    const hidden = slotPlacement(component, content).hidden;
    const own = new Map(component.nodes.map((node) => [node.id.value, node]));
    let total = 0;
    for (const layer of component.nodes) {
      if (hidden.has(layer.id.value) || layer.kind !== "instance" || layer.id.value === component.root_node_id.value) continue;
      const chosen = components.get(chosenComponentId(component, layer, values, document.components) ?? "");
      if (!chosen) continue;
      total += 1;
      if (!open.has(chosen.id.value)) {
        open.add(chosen.id.value);
        total += templateCount(chosen, levelValues(layer, values), childrenOf(layer, own), open);
        open.delete(chosen.id.value);
      }
    }
    return total;
  };
  /** Instances in a page layer's subtree, itself included when it is an instance. */
  const pageCount = (node: Node): number => {
    let total = 0;
    if (node.kind === "instance") {
      const component = components.get(node.component_ref?.value ?? "");
      total += 1 + (component ? templateCount(component, node.overrides, childrenOf(node, layers), new Set([component.id.value])) : 0);
    }
    for (const child of childrenOf(node, layers)) total += pageCount(child);
    return total;
  };
  return targets.reduce((sum, node) => sum + pageCount(node), 0);
}

/** Whether an instance stands inside one of the targets: in its component, at any depth, or in its slots. */
export function hasNestedInstance(document: Document, pageId: string, nodeIds: readonly string[]): boolean {
  return countDetachInstances(document, pageId, nodeIds, true) > detachTargets(document, pageId, nodeIds).length;
}

/** The reason a target cannot detach because it is locked, or null when all of them may go. */
export function detachLockedReason(document: Document, pageId: string, nodeIds: readonly string[]): string | null {
  const page = pageOf(document, pageId);
  if (!page) return null;
  for (const node of detachTargets(document, pageId, nodeIds)) {
    const block = selectionBlock(page, node.id.value);
    if (!block.ok && (block.reason === "locked" || block.reason === "locked-ancestor")) return describeSelectionBlock(page, node.id.value, block.reason);
  }
  return null;
}

/** One batch, one undo: a `DetachInstance` per target, `deep` when everything inside goes too. */
export function detachBatch(document: Document, pageId: string, nodeIds: readonly string[], deep: boolean): CanvasBatch {
  return {
    expected_revision: document.manifest.revision,
    operations: detachTargets(document, pageId, nodeIds).map((node) => ({ kind: "DetachInstance" as const, instance_id: node.id, ...(deep ? { deep: true as const } : {}) })),
  };
}

/** A single plain detach goes without a question; several, or everything inside, ask first. */
export const needsDetachConfirm = (targets: readonly Node[], deep: boolean): boolean => deep || targets.length > 1;

/** The question before a detach that takes more than one instance with it. Focus starts on Cancel. */
export function DetachDialog({ open, count, onCancel, onConfirm }: {
  open: boolean;
  count: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t, tCount } = useI18n();
  return (
    <ConfirmDialog
      open={open}
      title={t("detach.confirm.title")}
      onClose={onCancel}
      actions={
        <>
          <button type="button" className="lh-inspector-button" data-autofocus onClick={onCancel}>
            {t("ranges.confirm.cancel")}
          </button>
          <button type="button" className="lh-inspector-button" onClick={onConfirm}>
            {t("layers.menu.detach")}
          </button>
        </>
      }
    >
      <p>{tCount("detach.confirm.body", count)}</p>
    </ConfirmDialog>
  );
}
