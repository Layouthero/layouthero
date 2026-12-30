// V5-F10 (0.3.7, C002): create several components at once, one batch of CreateComponent.
import { componentsBySource, type Document } from "@layouthero/core";
import { buildComponentFromNode } from "./componentCommand.ts";
import type { CanvasBatch } from "./types.ts";
import { translateNow } from "../i18n/index.ts";

export type SeveralComponentsResult =
  | { ok: true; batch: CanvasBatch; componentIds: string[]; skipped: { id: string; reason: "instance" | "inside" }[] }
  | { ok: false; message: string };

export const MAX_SEVERAL_COMPONENTS = 100;

/** The chosen layers that can become components: not instances, and not the source of one already made. */
export function creatableSelection(document: Document, pageId: string, nodeIds: readonly string[]): string[] {
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return [];
  const sources = new Set(componentsBySource(document).keys());
  return nodeIds.filter((id) => {
    const node = page.nodes.find((item) => item.id.value === id);
    return node !== undefined && node.kind !== "instance" && !sources.has(id);
  });
}

export function createSeveralComponentsCommand(input: {
  document: Document;
  pageId: string;
  nodeIds: readonly string[];
  group?: string | null;
  drawnById?: Map<string, { width: number; height: number }>;
}): SeveralComponentsResult {
  if (input.nodeIds.length > MAX_SEVERAL_COMPONENTS) {
    return { ok: false, message: translateNow("createSeveral.fault.tooMany", { max: MAX_SEVERAL_COMPONENTS }) };
  }
  const page = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
  if (!page) return { ok: false, message: translateNow("createSeveral.fault.noPage") };
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const isInside = (nodeId: string, chosen: Set<string>): boolean => {
    let current = byId.get(nodeId);
    while (current?.parent_id) {
      if (chosen.has(current.parent_id.value)) return true;
      current = byId.get(current.parent_id.value);
    }
    return false;
  };
  const taken = new Set(input.document.components.map((component) => component.name));
  const operations: { kind: "CreateComponent"; component: Extract<ReturnType<typeof buildComponentFromNode>, { ok: true }>["component"] }[] = [];
  const skipped: { id: string; reason: "instance" | "inside" }[] = [];
  const componentIds: string[] = [];
  // Inside-ness is decided from the whole selection, not from what is already made: a child
  // listed before its parent is left out just the same.
  const chosen = new Set(input.nodeIds.filter((id) => byId.has(id)));
  for (const nodeId of input.nodeIds) {
    const node = byId.get(nodeId);
    if (!node) continue;
    if (node.kind === "instance") {
      skipped.push({ id: nodeId, reason: "instance" });
      continue;
    }
    if (isInside(nodeId, new Set([...chosen].filter((id) => id !== nodeId)))) {
      skipped.push({ id: nodeId, reason: "inside" });
      continue;
    }
    const base = node.name.trim() || translateNow("complib.defaultName");
    let name = base;
    let suffix = 2;
    while (taken.has(name)) {
      name = `${base} ${suffix}`;
      suffix += 1;
    }
    const built = buildComponentFromNode({
      document: input.document,
      pageId: input.pageId,
      sourceNodeId: nodeId,
      ...(input.drawnById?.get(nodeId) ? { drawn: input.drawnById.get(nodeId) } : {}),
      name,
      group: input.group ?? null,
    });
    if (!built.ok) return built;
    operations.push({ kind: "CreateComponent", component: built.component });
    componentIds.push(built.componentId);
    taken.add(name);
  }
  if (operations.length === 0) return { ok: false, message: translateNow("createSeveral.fault.none") };
  return {
    ok: true,
    batch: { expected_revision: input.document.manifest.revision, operations },
    componentIds,
    skipped,
  };
}
