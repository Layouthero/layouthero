import { describe, expect, it } from "vitest";
import { DocumentStore, parseId } from "@layouthero/core";
import { createInstanceCommand } from "./componentCommand.ts";
import { makeDsDoc, textCard } from "./dsUi.fixture.tsx";

describe("inserting a component that only a pinned release holds", () => {
  it("builds an instance of the pinned version, not a refusal", () => {
    const store = new DocumentStore({ document: makeDsDoc({ components: [textCard("old", "Old card", "Old")], nodes: [] }) });
    const run = (...operations: Parameters<DocumentStore["applyBatch"]>[0]["operations"]) =>
      expect(store.applyBatch({ expected_revision: store.getRevision(), operations }).ok).toBe(true);
    run({ kind: "PublishLibraryRelease", version: "v1" });
    // The live component goes away; the pinned release still holds it.
    run({ kind: "DeleteComponent", id: parseId("old") });
    run({ kind: "PinLibraryRelease", version: "v1" });
    const document = store.getDocument();
    expect(document.components).toHaveLength(0);
    expect(document.library?.releases[0]?.components).toHaveLength(1);
    const built = createInstanceCommand({ document, pageId: "page-1", componentId: "old" });
    expect(built.ok).toBe(true);
    if (built.ok) expect(built.batch.operations).toMatchObject([{ kind: "CreateInstance", component_id: { value: "old" } }]);
  });
});
