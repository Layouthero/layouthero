// V5-F08: a copy of a frame keeps its guides and grids: duplicated, or pasted into another project.
import { describe, expect, it } from "vitest";
import {
  DocumentStore, computeRequiredFeatures, createOwnerActor, fromJson, parseClipboardPayload, parseId, planClipboardPaste,
  serializeClipboard, serializeClipboardPayload, toJson, type Document, type Node, type Operation,
} from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { duplicateSelectionCommand } from "./duplicate.ts";

const helps = {
  guides: [{ id: parseId("g"), axis: "x" as const, position: 12 }],
  layout_grids: [
    { id: parseId("r"), kind: "rows" as const, count: 3, margin: 4, gutter: 4, visible: true },
    { id: parseId("q"), kind: "square" as const, size: 16, visible: false },
  ],
};
const source = (): Document => boxDocument([boxNode("card", null, [], { name: "Card", ...helps } as Partial<Node>)]);
const store = (document: Document) => new DocumentStore({ document, defaultActor: createOwnerActor("owner") });
function apply(target: DocumentStore, operations: Operation[]): Document {
  const result = target.applyBatch({ expected_revision: target.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
  return target.getDocument() as Document;
}
const found = (document: Document, id: string) => document.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;
const kept = (node: Node) => ({ guides: node.guides, layout_grids: node.layout_grids });

describe("V5-F08: a copied frame", () => {
  it("keeps its guides and grids when it is duplicated, and undo takes the copy whole", () => {
    const target = store(source());
    const made = duplicateSelectionCommand({ document: target.getDocument() as Document, pageId: "pg", selection: ["card"], memory: null });
    if (!made.ok) throw new Error(made.message);
    const document = apply(target, made.batch.operations as Operation[]);
    expect(kept(found(document, made.newIds[0]!))).toEqual(helps);
    target.undo();
    expect((target.getDocument() as Document).manifest.pages[0]!.nodes).toHaveLength(1);
  });

  it("keeps them when it is pasted into another project, which then needs guides.1", () => {
    const payload = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(source(), "pg", ["card"])));
    if (!payload.ok) throw new Error(payload.message);
    const empty = source();
    empty.manifest.pages[0] = { ...empty.manifest.pages[0]!, nodes: [], ordered_root_ids: [] };
    empty.manifest.project_id = parseId("other-project");
    const plan = planClipboardPaste({ document: empty, pageId: "pg", payload: payload.payload });
    if (!plan.ok) throw new Error(plan.message);
    const document = apply(store(empty), plan.operations);
    const [pasted] = document.manifest.pages[0]!.nodes;
    expect(kept(pasted!)).toEqual(helps);
    expect(computeRequiredFeatures(document)).toContain("guides.1");
    expect(kept(fromJson(toJson(document)).manifest.pages[0]!.nodes[0]!)).toEqual(helps);
  });
});
