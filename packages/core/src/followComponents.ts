// 0.3.6 "change once" (C009): when a batch changes a source that was in step with its component, the same
// batch carries the `UpdateComponent {nodes}` that follows it. One edit, one undo. The batch is played
// once, by a scratch `DocumentStore`, so every operation kind is followed exactly as the real store
// applies it. The check looks only at the layers the batch names, so a document with many components
// stays fast: a batch that names no source layer returns at once, and the scratch document keeps only
// the source trees and layers the batch names.
import type { Component, Document, Id, Node, Operation, Page } from "./index";
import { componentLayerChanges, componentLayersFromSource, componentSource, componentsBySource, type ComponentSource } from "./componentSource";
import { planComponentLayers } from "./componentSource";
import { DocumentStore } from "./commands";
import { resolvePinnedLibrary } from "./library";

const deepClone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export interface FollowWait {
  component: Id;
  /** Why it waits: `pinned`, `locked`, `already-behind`, `update-by-hand`, `refused: …`, `in-use: …`, `cycle`. */
  reason: string;
}

export interface FollowResult {
  /** The batch, with an `UpdateComponent {nodes}` appended for every component that follows. */
  batch: Operation[];
  /** Components whose source changed but that do not follow, with the reason. */
  waiting: FollowWait[];
}

/** Every id an operation names, for spotting layers a batch reaches into. */
function idsNamedBy(op: Operation): string[] {
  const found = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (typeof value !== "object" || value === null) return;
    const record = value as Record<string, unknown>;
    if (typeof record.value === "string" && Object.keys(record).length === 1) found.add(record.value);
    for (const [key, item] of Object.entries(record)) {
      if ((key === "id" || key === "parent_id" || key === "instance_id" || key === "page_id" || key === "component_id" || key === "target_component_id") && typeof item === "object" && item !== null && typeof (item as { value?: unknown }).value === "string") {
        found.add((item as { value: string }).value);
      }
      walk(item);
    }
  };
  walk(op);
  return [...found];
}

/** The layer and every layer around it, on its page: a source may stand inside a frame, or inside another source. */
function withAncestors(byId: ReadonlyMap<string, Node>, id: string): Set<string> {
  const found = new Set<string>();
  for (let at = byId.get(id); at && !found.has(at.id.value); at = at.parent_id ? byId.get(at.parent_id.value) : undefined) {
    found.add(at.id.value);
  }
  return found;
}

/** Whether the layer or one around it is locked. */
function isLocked(byId: ReadonlyMap<string, Node>, id: string): boolean {
  const seen = new Set<string>();
  for (let at = byId.get(id); at && !seen.has(at.id.value); at = at.parent_id ? byId.get(at.parent_id.value) : undefined) {
    if (at.locked) return true;
    seen.add(at.id.value);
  }
  return false;
}

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const inStep = (component: Component, nodes: readonly Node[]): boolean => {
  const changes = componentLayerChanges(component, nodes);
  return changes.added.length === 0 && changes.changed.length === 0 && changes.removed.length === 0;
};

/** Whether a named layer inside the source tree of `rootId` is locked (itself or an ancestor). */
function namedTouchedLocked(document: Document, rootId: string, named: ReadonlySet<string>, pageById: ReadonlyMap<string, Node>): boolean {
  const source = sourceOf(document, rootId);
  if (!source) return false;
  const byId = new Map(source.page.nodes.map((node) => [node.id.value, node]));
  const inside = new Set<string>();
  const queue = [rootId];
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (inside.has(id)) continue;
    inside.add(id);
    for (const child of byId.get(id)?.children ?? []) queue.push(child.value);
  }
  return [...named].some((id) => inside.has(id) && isLocked(pageById, id));
}

const sourceOf = (document: Document, rootId: string): ComponentSource | null => {
  for (const page of document.manifest.pages) {
    const root = page.nodes.find((node) => node.id.value === rootId);
    if (root) return { page, root };
  }
  return null;
};

/**
 * The copies that may hold something of these components, with what stands in them: their own values and slot content
 * are what an update can take away, so the scratch document must keep them. A copy of a component that holds a copy of
 * one of them counts too.
 */
function copiesOf(document: Document, componentIds: ReadonlySet<string>): string[] {
  const holding = new Set(componentIds);
  const copies = (node: Node) => node.kind === "instance" && node.component_ref !== null && holding.has(node.component_ref.value);
  for (let grown = true; grown; ) {
    grown = false;
    for (const component of document.components) {
      if (!holding.has(component.id.value) && component.nodes.some(copies)) {
        holding.add(component.id.value);
        grown = true;
      }
    }
  }
  return document.manifest.pages.flatMap((page) => {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const found = page.nodes.filter(copies).map((node) => node.id.value);
    for (let at = 0; at < found.length; at += 1) for (const child of byId.get(found[at]!)?.children ?? []) found.push(child.value);
    return found;
  });
}

/**
 * The document a scratch store needs to play the batch: the pages that hold a named source root or a copy, pruned
 * to the source trees, the copies and every layer the batch names (plus their ancestors), and the components those
 * trees, the batch and the candidate components can reach. Anything the batch needs beyond this makes
 * the scratch store refuse, and the caller returns the batch as it is.
 */
function scratchDocument(document: Document, candidateRoots: ReadonlySet<string>, named: ReadonlySet<string>): Document {
  const pages: Page[] = [];
  for (const page of document.manifest.pages) {
    // A page the batch names a layer on, not only a page holding a candidate source.
    if (!page.nodes.some((node) => candidateRoots.has(node.id.value) || named.has(node.id.value))) continue;
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const keep = new Set<string>();
    const keepTree = (rootId: string) => {
      const queue = [rootId];
      while (queue.length > 0) {
        const id = queue.pop()!;
        if (keep.has(id)) continue;
        keep.add(id);
        for (const child of byId.get(id)?.children ?? []) queue.push(child.value);
      }
    };
    for (const rootId of candidateRoots) if (byId.has(rootId)) keepTree(rootId);
    for (const id of named) if (byId.has(id)) keep.add(id);
    // Ancestors of kept layers, so parent links still resolve.
    for (const id of [...keep]) {
      let at = byId.get(id);
      const seen = new Set<string>();
      while (at?.parent_id && !seen.has(at.parent_id.value)) {
        seen.add(at.parent_id.value);
        keep.add(at.parent_id.value);
        at = byId.get(at.parent_id.value);
      }
    }
    // Children arrays name pruned layers too: cut them, or the node graph refuses.
    const nodes = page.nodes.filter((node) => keep.has(node.id.value)).map((node) => {
      const clone = deepClone(node);
      clone.children = clone.children.filter((child) => keep.has(child.value));
      return clone;
    });
    const kept: Page = {
      ...page,
      ordered_root_ids: page.ordered_root_ids.filter((id) => keep.has(id.value)),
      nodes,
    };
    // Cut what names a layer that is gone, so the cut document still validates.
    if (kept.sections) {
      kept.sections = kept.sections
        .map((section) => ({ ...section, frame_ids: section.frame_ids.filter((id) => keep.has(id.value)) }))
        .filter((section) => section.frame_ids.length > 0);
    }
    if (kept.prototype) {
      const links = kept.prototype.links.filter((link) =>
        keep.has(link.source_node_id.value) && keep.has(link.target_frame_id.value) &&
        (link.variant_change === undefined || keep.has(link.variant_change.instance_node_id.value)));
      const start = kept.prototype.start_frame_id && keep.has(kept.prototype.start_frame_id.value) ? kept.prototype.start_frame_id : undefined;
      kept.prototype = start || links.length > 0 ? { ...(start ? { start_frame_id: start } : {}), links } : undefined;
    }
    pages.push(kept);
  }
  const wantedComponents = new Set<string>([...candidateRoots].flatMap((root) => (componentsBySource(document).get(root) ?? []).map((c) => c.id.value)));
  for (const id of named) wantedComponents.add(id);
  // A set names its members; dropping one would make the pruned document fail validation.
  for (const set of document.component_sets ?? []) for (const member of set.members) wantedComponents.add(member.component_id.value);
  // Components an instance inside a kept tree stands for, slot allowances, and components
  // a value names (a swap target): followed to the end, in whatever order the list stands.
  const namedByValue = (value: unknown): string[] => {
    const found: string[] = [];
    const walk = (item: unknown): void => {
      if (Array.isArray(item)) { item.forEach(walk); return; }
      if (typeof item !== "object" || item === null) return;
      const record = item as Record<string, unknown>;
      if (typeof record.value === "string" && Object.keys(record).length === 1) found.push(record.value);
      Object.values(record).forEach(walk);
    };
    walk(value);
    return found;
  };
  const componentIds = new Set(document.components.map((component) => component.id.value));
  const collectFromNodes = (nodes: readonly Node[]) => {
    for (const node of nodes) {
      if (node.component_ref) wantedComponents.add(node.component_ref.value);
      for (const id of namedByValue(node.overrides)) if (componentIds.has(id)) wantedComponents.add(id);
    }
  };
  let changed = true;
  while (changed) {
    changed = false;
    const before = wantedComponents.size;
    for (const page of pages) collectFromNodes(page.nodes);
    for (const component of document.components) {
      if (!wantedComponents.has(component.id.value)) continue;
      collectFromNodes(component.nodes);
      for (const slot of component.slots ?? []) {
        for (const id of [...(slot.allowed_components ?? []), ...(slot.preferred ?? [])]) {
          if (!wantedComponents.has(id.value)) wantedComponents.add(id.value);
        }
      }
    }
    changed = wantedComponents.size > before;
  }
  // Sets stand only with their kept members; the library is left out (pin checks read the real document).
  const component_sets = (document.component_sets ?? [])
    .map((set) => ({ ...set, members: set.members.filter((member) => wantedComponents.has(member.component_id.value)) }))
    .filter((set) => set.members.length > 0);
  const presentNodeIds = new Set(pages.flatMap((page) => page.nodes.map((node) => node.id.value)));
  return {
    ...document,
    manifest: { ...document.manifest, pages },
    components: document.components.filter((component) => wantedComponents.has(component.id.value)).map((component) => deepClone(component)),
    ...(component_sets.length > 0 ? { component_sets } : {}),
    ...(document.quality_reviews ? { quality_reviews: document.quality_reviews.filter((review) => presentNodeIds.has(review.node_id.value)) } : {}),
    library: undefined,
  };
}

/**
 * Why a component that is behind waits, from the document alone: a lock on its source, an
 * update-by-hand flag, or a pin on the library. The order is the one `withFollowingComponents` checks.
 * The standing badge and the follow share this, so the reason is written once.
 */
export function followBlocker(document: Document, component: Component): "locked" | "update-by-hand" | "pinned" | null {
  const source = componentSource(document, component);
  if (source) {
    const byId = new Map(source.page.nodes.map((node) => [node.id.value, node]));
    for (let at: Node | undefined = source.root; at; at = at.parent_id ? byId.get(at.parent_id.value) : undefined) {
      if (at.locked) return "locked";
    }
  }
  if (component.update_by_hand === true) return "update-by-hand";
  if (document.library?.pin && resolvePinnedLibrary(document).components.some((item) => item.id.value === component.id.value)) return "pinned";
  return null;
}

/**
 * The batch, followed by an `UpdateComponent {nodes}` for every component whose source was in step with it
 * before the batch and differs after it. Nothing else is changed. A component that does not follow waits,
 * with the reason, so the screen can say it.
 */
export function withFollowingComponents(document: Document, batch: readonly Operation[]): FollowResult {
  const bySourceRoot = componentsBySource(document);
  if (bySourceRoot.size === 0) return { batch: [...batch], waiting: [] };

  // Cheap look: does any operation name a layer in the source of a component?
  const pageById = new Map<string, Node>();
  for (const page of document.manifest.pages) for (const node of page.nodes) pageById.set(node.id.value, node);
  const named = new Set<string>();
  const candidateRoots = new Set<string>();
  for (const op of batch) {
    for (const id of idsNamedBy(op)) {
      named.add(id);
      for (const at of withAncestors(pageById, id)) if (bySourceRoot.has(at)) candidateRoots.add(at);
    }
  }
  if (candidateRoots.size === 0) return { batch: [...batch], waiting: [] };

  const handled = new Set(batch.filter((op) => op.kind === "UpdateComponent").map((op) => op.id.value));
  // A locked layer refuses the edit in the real store too, but the reason still belongs to the
  // screen, so it is read before the scratch run instead of being swallowed by a refusal.
  const lockedWaiting: FollowWait[] = [];
  const lockedComponents = new Set<string>();
  for (const rootId of candidateRoots) {
    for (const component of bySourceRoot.get(rootId) ?? []) {
      if (handled.has(component.id.value)) continue;
      if (namedTouchedLocked(document, rootId, named, pageById)) {
        lockedComponents.add(component.id.value);
        lockedWaiting.push({ component: component.id, reason: "locked" });
      }
    }
  }
  const play = (doc: Document): Document | null => {
    try {
      const store = new DocumentStore({ document: doc, maxHistoryEntries: 0, freezeSnapshots: false });
      const applied = store.applyBatch({ expected_revision: document.manifest.revision, operations: [...batch] });
      return applied.ok ? store.getDocument() : null;
    } catch {
      return null;
    }
  };
  // The cut document first; when it is still refused, the whole document: slow and right is
  // better than fast and silent. Only when the whole document refuses does the follow give up.
  const candidates = new Set([...candidateRoots].flatMap((rootId) => (bySourceRoot.get(rootId) ?? []).map(({ id }) => id.value)));
  const kept = new Set([...named, ...copiesOf(document, candidates)]);
  const after = play(scratchDocument(document, candidateRoots, kept)) ?? play(deepClone(document));
  if (!after) return { batch: [...batch], waiting: lockedWaiting };

  const following = new Map<string, { component: Component; nodes: Node[] }>();
  const waiting: FollowWait[] = [];
  for (const rootId of candidateRoots) {
    for (const component of bySourceRoot.get(rootId) ?? []) {
      if (handled.has(component.id.value) || lockedComponents.has(component.id.value)) continue;
      const beforeSource = sourceOf(document, rootId);
      const afterSource = sourceOf(after, rootId);
      if (!beforeSource || !afterSource) {
        waiting.push({ component: component.id, reason: "refused: the source root is gone" });
        continue;
      }
      const subtreeIds = (source: ComponentSource): Set<string> => {
        const byId = new Map(source.page.nodes.map((node) => [node.id.value, node]));
        const found = new Set<string>();
        const queue = [source.root.id.value];
        while (queue.length > 0) {
          const id = queue.pop()!;
          if (found.has(id)) continue;
          found.add(id);
          for (const child of byId.get(id)?.children ?? []) queue.push(child.value);
        }
        return found;
      };
      const beforeIds = subtreeIds(beforeSource);
      const afterIds = subtreeIds(afterSource);
      const beforeById = new Map(beforeSource.page.nodes.filter((node) => beforeIds.has(node.id.value)).map((node) => [node.id.value, node]));
      const afterById = new Map(afterSource.page.nodes.filter((node) => afterIds.has(node.id.value)).map((node) => [node.id.value, node]));
      const changedIds = new Set<string>();
      for (const [id, node] of beforeById) if (!afterById.has(id) || !sameValue(node, afterById.get(id))) changedIds.add(id);
      for (const id of afterById.keys()) if (!beforeById.has(id)) changedIds.add(id);
      if ([...changedIds].some((id) => isLocked(beforeById, id))) {
        waiting.push({ component: component.id, reason: "locked" });
        continue;
      }
      if (!inStep(component, componentLayersFromSource(component, beforeSource))) {
        waiting.push({ component: component.id, reason: "already-behind" });
        continue;
      }
      const blocker = followBlocker(document, component);
      if (blocker === "update-by-hand") {
        waiting.push({ component: component.id, reason: "update-by-hand" });
        continue;
      }
      if (blocker === "pinned") {
        waiting.push({ component: component.id, reason: "pinned" });
        continue;
      }
      const afterNodes = componentLayersFromSource(component, afterSource);
      if (inStep(component, afterNodes)) continue;
      following.set(component.id.value, { component, nodes: afterNodes });
    }
  }

  // Inner first: a component whose layers hold an instance of another following component comes after it.
  const ordered: Array<{ component: Component; nodes: Node[] }> = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string): boolean => {
    if (state.get(id) === "done") return true;
    if (state.get(id) === "visiting") return false;
    const entry = following.get(id)!;
    state.set(id, "visiting");
    for (const node of entry.nodes) {
      if (node.kind === "instance" && node.component_ref && following.has(node.component_ref.value) && !visit(node.component_ref.value)) return false;
    }
    state.set(id, "done");
    ordered.push(entry);
    return true;
  };
  for (const id of following.keys()) {
    if (state.get(id) === "done") continue;
    if (!visit(id)) {
      for (const entry of following.values()) {
        if (state.get(entry.component.id.value) !== "done") waiting.push({ component: entry.component.id, reason: "cycle" });
      }
      break;
    }
  }

  // Plan against the document after the batch, with inner follows already written in.
  const work = deepClone(after);
  const ops: Operation[] = [];
  for (const { component, nodes } of ordered) {
    const planned = planComponentLayers(work, component.id, nodes);
    if (!planned.ok) {
      waiting.push({ component: component.id, reason: `refused: ${planned.message}` });
      continue;
    }
    if (planned.plan.losses.length > 0) {
      waiting.push({ component: component.id, reason: `in-use: ${planned.plan.losses.map((loss) => `${loss.kind} ${loss.key}`).join("; ")}` });
      continue;
    }
    const target = work.components.find((item) => item.id.value === component.id.value);
    if (target) target.nodes = deepClone(nodes);
    ops.push({ kind: "UpdateComponent", id: component.id, patch: { nodes } });
  }
  return { batch: [...batch, ...ops], waiting };
}
