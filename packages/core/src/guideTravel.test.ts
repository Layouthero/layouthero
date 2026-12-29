// V5-F08: guides and grids travel with their frame. The same steps and the same answers as
// `benchmarks/native/commands/tests/guide_travel.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, computeRequiredFeatures, createOwnerActor, parseDocumentJson, parseId, toJson, type Component, type Document, type Operation } from "./index";

const cases = JSON.parse(readFileSync(new URL("./__fixtures__/guide-travel-cases.json", import.meta.url), "utf8")) as {
  document: Record<string, unknown>;
  component: Record<string, unknown>;
  guides: unknown[];
  layout_grids: unknown[];
};

const read = (value: unknown): Document => {
  const parsed = parseDocumentJson(JSON.stringify(value));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
};
const written = (document: Document) => JSON.parse(toJson(document)) as any;
const helps = (node: any) => ({ guides: node.guides, layout_grids: node.layout_grids });

describe("V5-F08: guides and grids of a component", () => {
  it("stay with the main layers, in a release and in a detached instance; an instance has none", () => {
    // The component as a file holds it, read by the parser of documents.
    const component = read({ ...cases.document, components: [cases.component] }).components[0] as Component;
    const store = new DocumentStore({ document: read(cases.document), defaultActor: createOwnerActor("owner") });
    const apply = (...operations: Operation[]) => {
      const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
      if (!result.ok) throw new Error(result.error.message);
      return written(store.getDocument() as Document);
    };
    const expected = { guides: cases.guides, layout_grids: cases.layout_grids };

    let file = apply({ kind: "CreateComponent", component });
    expect(helps(file.components[0].nodes[0])).toEqual(expected);
    file = apply({ kind: "PublishLibraryRelease", version: "1.0.0" });
    expect(helps(file.library.releases[0].components[0].nodes[0])).toEqual(expected);
    file = apply({ kind: "CreateInstance", id: parseId("copy"), component_id: parseId("card"), page_id: parseId("page-1") });
    const instance = file.manifest.pages[0].nodes.find((node: any) => node.id === "copy");
    expect(helps(instance)).toEqual({ guides: undefined, layout_grids: undefined });
    file = apply({ kind: "DetachInstance", instance_id: parseId("copy") });
    expect(helps(file.manifest.pages[0].nodes.find((node: any) => node.id === "copy"))).toEqual(expected);
    store.undo();
    expect(written(store.getDocument() as Document).manifest.pages[0].nodes.find((node: any) => node.id === "copy").guides).toBeUndefined();

    // Only the release holds them now: an older version must still refuse the file.
    file = apply({ kind: "DeleteNode", id: parseId("copy") }, { kind: "DeleteComponent", id: parseId("card") });
    expect(file.components).toEqual([]);
    expect(computeRequiredFeatures(store.getDocument() as Document)).toContain("guides.1");
    expect(file.manifest.required_features).toContain("guides.1");
  });
});
