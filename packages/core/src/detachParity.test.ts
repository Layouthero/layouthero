// V5-F05: a detached instance is as large as it was seen, in both cores; `detach_parity.rs` reads this file too.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { boundNode, DocumentStore, parseDocumentJson, parseId } from "./index";

const file = JSON.parse(readFileSync(new URL("./__fixtures__/detach-parity.json", import.meta.url), "utf8")) as {
  document: unknown;
  expected: Record<string, { width: number; height: number; bindings: Record<string, string> }>;
};

describe("detaching an instance whose component takes its size from variables", () => {
  it.each(Object.entries(file.expected))("keeps the size of the instance '%s'", (id, expected) => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DetachInstance", instance_id: parseId(id) }] });
    expect(made.ok ? "" : made.error.message).toBe("");
    const document = store.getDocument();
    const node = document.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
    const seen = boundNode(document, node, "light").geometry;
    const bindings = Object.fromEntries(Object.entries(node.token_bindings ?? {}).flatMap(([key, value]) => (value ? [[key, value.value]] : [])));
    expect({ width: seen.width, height: seen.height, bindings }).toEqual(expected);
  });
});
