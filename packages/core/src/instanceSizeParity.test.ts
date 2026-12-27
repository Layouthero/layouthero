// V5-F05: a new instance takes the size and limits that the component's variables give, in both cores;
// `instance_size_parity.rs` reads the same file.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId } from "./index";

const file = JSON.parse(readFileSync(new URL("./__fixtures__/instance-size-parity.json", import.meta.url), "utf8")) as {
  document: unknown;
  component_id: string;
  expected: { width: number; height: number; min: [number, number]; max: [number, number] };
};

describe("a new instance of a component that takes its size from variables", () => {
  it("is as large as the component is seen", () => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const made = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "CreateInstance", id: parseId("new"), component_id: parseId(file.component_id), page_id: parseId("page") }],
    });
    expect(made.ok ? "" : made.error.message).toBe("");
    const node = store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect({ width: node.geometry.width, height: node.geometry.height, min: node.min, max: node.max }).toEqual(file.expected);
  });
});
