// Isolated render diff — M3-05 / C3-03.
// Compares base vs proposed document without mutating either.
// Dependency-aware: reports affected instance ids, dependency counts and
// exact affected pages/frames.
import type {
  Document,
  Id,
  PreviewDiff,
} from "@layouthero/core";
import { canonicalJson, affectedInstanceIds, componentUsage } from "@layouthero/core";
import type { ProposalDiff } from "./types";

type NodeLike = NonNullable<Document["manifest"]["pages"][number]["nodes"][number]>;

function collectNodesMap(doc: Document): Map<string, NodeLike> {
  const map = new Map<string, NodeLike>();
  for (const page of doc.manifest.pages) {
    for (const node of page.nodes) {
      map.set(node.id.value, node);
    }
  }
  for (const comp of doc.components) {
    for (const node of comp.nodes) {
      map.set(node.id.value, node);
    }
  }
  return map;
}

interface NodeLocation {
  pageId: Id;
  rootFrameId: Id;
}

function collectLocations(doc: Document): Map<string, NodeLocation> {
  const locations = new Map<string, NodeLocation>();
  for (const page of doc.manifest.pages) {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const rootOf = (node: NodeLike): Id => {
      let current: NodeLike = node;
      const seen = new Set<string>();
      while (current.parent_id && !seen.has(current.id.value)) {
        seen.add(current.id.value);
        const parent = byId.get(current.parent_id.value);
        if (!parent) return current.id;
        current = parent;
      }
      return current.id;
    };
    for (const node of page.nodes) {
      locations.set(node.id.value, { pageId: page.id, rootFrameId: rootOf(node) });
    }
  }
  return locations;
}

function uniqueIds(ids: Id[]): Id[] {
  const seen = new Set<string>();
  const out: Id[] = [];
  for (const id of ids) {
    if (seen.has(id.value)) continue;
    seen.add(id.value);
    out.push(id);
  }
  return out;
}

/** The sets whose following of the width a proposal turns on, off or to another property, with their variants. */
function widthSetChanges(base: Document, proposed: Document): Array<{ id: Id; kind: "added" | "removed" | "modified"; members: string[] }> {
  const before = new Map((base.component_sets ?? []).map((set) => [set.id.value, set]));
  const after = new Map((proposed.component_sets ?? []).map((set) => [set.id.value, set]));
  return [...new Set([...before.keys(), ...after.keys()])].flatMap((key) => {
    const [was, is] = [before.get(key), after.get(key)];
    if (was?.width_axis === is?.width_axis) return [];
    return [{
      id: (is ?? was)!.id,
      kind: !was ? ("added" as const) : !is ? ("removed" as const) : ("modified" as const),
      members: [...(was?.members ?? []), ...(is?.members ?? [])].map((member) => member.component_id.value),
    }];
  });
}

/** The instances of the pages that draw one of these components, directly or through another one. */
function instancesHolding(doc: Document, wanted: ReadonlySet<string>): Id[] {
  if (wanted.size === 0) return [];
  const holding = new Set(wanted);
  for (let size = -1; size !== holding.size; ) {
    size = holding.size;
    for (const component of doc.components) {
      if (component.nodes.some((node) => node.component_ref && holding.has(node.component_ref.value))) holding.add(component.id.value);
    }
  }
  return doc.manifest.pages.flatMap((page) =>
    page.nodes.filter((node) => node.component_ref && holding.has(node.component_ref.value)).map((node) => node.id),
  );
}

export function computeProposalDiff(base: Document, proposed: Document): ProposalDiff {
  const baseMap = collectNodesMap(base);
  const nextMap = collectNodesMap(proposed);
  const added_ids: Id[] = [];
  const removed_ids: Id[] = [];
  const modified_ids: Id[] = [];

  for (const [idStr, nextNode] of nextMap.entries()) {
    const baseNode = baseMap.get(idStr);
    if (!baseNode) {
      added_ids.push(nextNode.id);
    } else if (canonicalJson(baseNode) !== canonicalJson(nextNode)) {
      modified_ids.push(nextNode.id);
    }
  }
  for (const [idStr, baseNode] of baseMap.entries()) {
    if (!nextMap.has(idStr)) {
      removed_ids.push(baseNode.id);
    }
  }

  const baseTokens = new Map(base.tokens.map((t) => [t.id.value, t]));
  const nextTokens = new Map(proposed.tokens.map((t) => [t.id.value, t]));
  for (const [idStr, nextTok] of nextTokens.entries()) {
    const baseTok = baseTokens.get(idStr);
    if (!baseTok) {
      added_ids.push(nextTok.id);
    } else if (canonicalJson(baseTok) !== canonicalJson(nextTok)) {
      modified_ids.push(nextTok.id);
    }
  }
  for (const [idStr, baseTok] of baseTokens.entries()) {
    if (!nextTokens.has(idStr)) {
      removed_ids.push(baseTok.id);
    }
  }

  if (
    (base.manifest.artwork_theme ?? "light") !== (proposed.manifest.artwork_theme ?? "light") ||
    base.manifest.language !== proposed.manifest.language ||
    canonicalJson(base.manifest.breakpoints ?? []) !== canonicalJson(proposed.manifest.breakpoints ?? [])
  ) {
    modified_ids.push(proposed.manifest.document_id);
  }

  const baseComps = new Map(base.components.map((c) => [c.id.value, c]));
  const nextComps = new Map(proposed.components.map((c) => [c.id.value, c]));
  for (const [idStr, nextComp] of nextComps.entries()) {
    const baseComp = baseComps.get(idStr);
    if (!baseComp) {
      added_ids.push(nextComp.id);
    } else if (canonicalJson(baseComp) !== canonicalJson(nextComp)) {
      modified_ids.push(nextComp.id);
    }
  }
  for (const [idStr, baseComp] of baseComps.entries()) {
    if (!nextComps.has(idStr)) {
      removed_ids.push(baseComp.id);
    }
  }

  const widthChanged = widthSetChanges(base, proposed);
  for (const change of widthChanged) (change.kind === "added" ? added_ids : change.kind === "removed" ? removed_ids : modified_ids).push(change.id);

  const affected_instance_ids = uniqueIds([
    ...affectedInstanceIds(base, proposed),
    ...instancesHolding(proposed, new Set(widthChanged.flatMap((change) => change.members))),
  ]);
  const dependency_counts: Record<string, number> = {};
  if (
    affected_instance_ids.length > 0 ||
    canonicalJson(base.components) !== canonicalJson(proposed.components)
  ) {
    for (const comp of proposed.components) {
      const usage = componentUsage(proposed, comp.id);
      if (usage.instance_ids.length > 0) {
        dependency_counts[comp.id.value] = usage.instance_ids.length;
      }
    }
  }

  const baseLocations = collectLocations(base);
  const nextLocations = collectLocations(proposed);
  const pageIds: Id[] = [];
  const frameIds: Id[] = [];
  const mark = (nodeId: string): void => {
    const loc = nextLocations.get(nodeId) ?? baseLocations.get(nodeId);
    if (!loc) return;
    pageIds.push(loc.pageId);
    frameIds.push(loc.rootFrameId);
  };
  for (const id of [...added_ids, ...removed_ids, ...modified_ids]) mark(id.value);
  for (const id of affected_instance_ids) mark(id.value);

  // Document-level changes (theme, width ranges) affect every page.
  if (modified_ids.some((id) => id.value === proposed.manifest.document_id.value)) {
    for (const page of proposed.manifest.pages) {
      pageIds.push(page.id);
      for (const rootId of page.ordered_root_ids) frameIds.push(rootId);
    }
  }

  const affected_page_ids = uniqueIds(pageIds);
  const affected_frame_ids = uniqueIds(frameIds);

  const diff: PreviewDiff = {
    added_ids,
    removed_ids,
    modified_ids,
    ...(affected_instance_ids.length > 0 ? { affected_instance_ids } : {}),
    ...(Object.keys(dependency_counts).length > 0 ? { dependency_counts } : {}),
    affected_page_ids,
    affected_frame_ids,
  };

  return {
    added_ids: diff.added_ids,
    removed_ids: diff.removed_ids,
    modified_ids: diff.modified_ids,
    ...(diff.affected_instance_ids ? { affected_instance_ids: diff.affected_instance_ids } : {}),
    ...(diff.dependency_counts ? { dependency_counts: diff.dependency_counts } : {}),
    affected_page_ids,
    affected_frame_ids,
  };
}
