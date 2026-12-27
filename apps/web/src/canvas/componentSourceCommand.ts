import {
  componentLayerChanges,
  componentLayersFromSource,
  componentSource,
  componentsBySource,
  componentUsage,
  editableComponentCopy,
  planComponentLayers,
  resolvePinnedLibrary,
  sameLayerValue,
  sourceLayers,
  type Component,
  type ComponentLoss,
  type ComponentPatch,
  type ComponentSource,
  type ComponentSourceChanges,
  type Document,
  type Node,
  type NodePatch,
  type Operation,
  type Page,
} from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import { storedDocumentOf } from "./boundValues.ts";
import type { CanvasBatch } from "./types.ts";

/** A component whose source is the asked layer, or has it inside. */
export interface SourceOf {
  component: Component;
  source: ComponentSource;
  /** Whether the asked layer is the source itself. */
  whole: boolean;
  changes: ComponentSourceChanges;
  differs: boolean;
  instances: number;
}

/** The components made from the layer, or from the nearest layer around it that is a source. */
export function sourcesAt(shown: Document, pageId: string, nodeId: string, sources = componentsBySource(shown)): SourceOf[] {
  if (sources.size === 0) return [];
  const document = storedDocumentOf(shown);
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  const byId = new Map(page?.nodes.map((node) => [node.id.value, node]));
  const seen = new Set<string>();
  for (let at = byId.get(nodeId); at && !seen.has(at.id.value); at = at.parent_id ? byId.get(at.parent_id.value) : undefined) {
    seen.add(at.id.value);
    const root = at;
    const components = sources.get(root.id.value);
    if (!components) continue;
    return components.map((component) => {
      const source = { page: page!, root };
      const changes = componentLayerChanges(component, componentLayersFromSource(component, source));
      return {
        component,
        source,
        whole: root.id.value === nodeId,
        changes,
        differs: changes.added.length + changes.changed.length + changes.removed.length > 0,
        instances: componentUsage(document, component.id).instance_ids.length,
      };
    });
  }
  return [];
}

const pinnedAway = (document: Document, component: Component): string | null => {
  const pinned = resolvePinnedLibrary(document);
  return pinned.pinned && pinned.components.some(({ id }) => id.value === component.id.value)
    ? translateNow("compsrc.pinned", { name: component.name, version: pinned.version ?? "" })
    : null;
};

/** The locked layer that keeps this one from being used: itself or a layer around it. */
function lockedAt({ page, root }: ComponentSource): Node | undefined {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  for (let at: Node | undefined = root; at; at = at.parent_id ? byId.get(at.parent_id.value) : undefined) if (at.locked) return at;
  return undefined;
}

export type SourceUpdate = { ok: true; batch: CanvasBatch; components: Component[]; losses: ComponentLoss[] } | { ok: false; message: string };

/** Gives the components the layers of their sources, in one step. `losses` are to be shown before the batch is run. */
export function updateFromSourceCommand(shown: Document, componentIds: readonly string[]): SourceUpdate {
  const document = storedDocumentOf(shown);
  const operations: Operation[] = [];
  const updated: Component[] = [];
  const losses: ComponentLoss[] = [];
  for (const id of componentIds) {
    const component = document.components.find((item) => item.id.value === id);
    const source = component && componentSource(document, component);
    if (!component || !source) return { ok: false, message: translateNow("compsrc.noSource") };
    const nodes = componentLayersFromSource(component, source);
    const changes = componentLayerChanges(component, nodes);
    if (changes.added.length + changes.changed.length + changes.removed.length === 0) continue;
    const pinned = pinnedAway(document, component);
    if (pinned) return { ok: false, message: pinned };
    const locked = lockedAt(source);
    if (locked) return { ok: false, message: translateNow("compsrc.locked", { layer: locked.name, name: component.name }) };
    const planned = planComponentLayers(document, component.id, nodes);
    if (!planned.ok) {
      const name = (value: string) => document.components.find((item) => item.id.value === value)?.name ?? value;
      return {
        ok: false,
        message: planned.cycle
          ? translateNow("compsrc.cycle", { name: component.name, chain: planned.cycle.chain.map(({ value }) => name(value)).join(" → ") })
          : translateNow("cmdErr.VALIDATION"),
      };
    }
    losses.push(...planned.plan.losses);
    updated.push(component);
    operations.push({ kind: "UpdateComponent", id: component.id, patch: { nodes }, ...(planned.plan.losses.length > 0 ? { confirm: true } : {}) });
  }
  if (operations.length === 0) return { ok: false, message: translateNow("compsrc.same") };
  return { ok: true, batch: { expected_revision: document.manifest.revision, operations }, components: updated, losses };
}

export type EditableCopy = { ok: true; batch: CanvasBatch; rootId: string } | { ok: false; message: string };

/** Puts an editable copy of the component on the page; from then on it is the source. */
export function editableCopyCommand(document: Document, page: Page, component: Component, at: { x: number; y: number }): EditableCopy {
  const pinned = pinnedAway(document, component);
  if (pinned) return { ok: false, message: pinned };
  const layers = editableComponentCopy(document, component);
  const root = layers?.[0];
  if (!layers || !root) return { ok: false, message: translateNow("compsrc.noRoom", { name: component.name }) };
  const operations: Operation[] = layers.map((node) => ({
    kind: "CreateNode",
    page_id: page.id,
    // Nothing goes into a locked layer, so the locks come last, from the inside.
    node: { ...node, locked: false, children: [], ...(node === root ? { geometry: { ...node.geometry, x: at.x, y: at.y } } : {}) },
  }));
  for (const node of [...layers].reverse()) if (node.locked) operations.push({ kind: "UpdateNode", id: node.id, patch: { locked: true } });
  return { ok: true, rootId: root.id.value, batch: { expected_revision: document.manifest.revision, operations } };
}

/** Where the source lies and what it is called on the page is not the component's matter. */
const OF_THE_PAGE = new Set(["name", "visible", "locked", "geometry"]);

/**
 * The same change for the source, so that the next update from it does not take the change back. A value that the
 * source already has different is left: that is work of the user which waits for an update.
 */
export function sourceOperations(shown: Document, component: Component, patches: ComponentPatch["node_patches"]): Operation[] {
  const document = storedDocumentOf(shown);
  const source = patches?.length ? componentSource(document, component) : null;
  if (!source) return [];
  const layers = sourceLayers(component, source);
  return (patches ?? []).flatMap(({ id, patch }): Operation[] => {
    const layer = layers.get(id.value);
    const template = component.nodes.find((node) => node.id.value === id.value);
    if (!layer || !template || lockedAt({ page: source.page, root: layer })) return [];
    const kept = Object.entries(patch).filter(
      ([key]) => !(layer === source.root && OF_THE_PAGE.has(key)) && sameLayerValue(layer[key as keyof Node], template[key as keyof Node]),
    );
    return kept.length > 0 ? [{ kind: "UpdateNode", id: layer.id, patch: Object.fromEntries(kept) as NodePatch }] : [];
  });
}
