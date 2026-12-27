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

const placed = JSON.parse(readFileSync(new URL("./__fixtures__/instance-in-mode-parity.json", import.meta.url), "utf8")) as {
  document: unknown;
  component_id: string;
  cases: Array<{ name: string; page_id: string | null; parent_id: string | null; expected: { width: number; height: number; min: [number, number]; max: [number, number] } }>;
};

describe("a new instance where a mode is in force", () => {
  it.each(placed.cases)("is as large as it is seen $name", ({ page_id, parent_id, expected }) => {
    const parsed = parseDocumentJson(JSON.stringify(placed.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const made = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "CreateInstance",
          id: parseId("new"),
          component_id: parseId(placed.component_id),
          ...(page_id ? { page_id: parseId(page_id) } : {}),
          ...(parent_id ? { parent_id: parseId(parent_id) } : {}),
        },
      ],
    });
    expect(made.ok ? "" : made.error.message).toBe("");
    const node = store.getDocument().manifest.pages.flatMap((page) => page.nodes).find((item) => item.id.value === "new")!;
    expect({ width: node.geometry.width, height: node.geometry.height, min: node.min, max: node.max }).toEqual(expected);
  });
});
