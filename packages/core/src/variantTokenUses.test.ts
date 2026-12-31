// A variable that only a variant of a component holds counts as used, also on an item of a fill, a stroke or a
// shadow. The Rust core reads the same file: `variant_token_uses.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, documentDependencyGraph, parseDocumentJson, parseId, type Document } from "./index";

const file = JSON.parse(readFileSync(new URL("./__fixtures__/variant-token-uses.json", import.meta.url), "utf8")) as {
  document: { components: { variants: { properties: unknown }[] }[] };
  instance: { id: string };
  cases: { why: string; token: string; properties?: Record<string, unknown>; instance?: Record<string, unknown> }[];
};

type Case = (typeof file)["cases"][number];

/** The document with what the case holds: values of a variant, or of an instance placed on the page. */
function read({ properties, instance }: Case): Document {
  const raw = structuredClone(file.document) as (typeof file)["document"] & { manifest: { pages: { nodes: unknown[]; ordered_root_ids: string[] }[] } };
  if (properties) raw.components[0]!.variants[1]!.properties = properties;
  if (instance) {
    raw.manifest.pages[0]!.nodes.push({ ...file.instance, overrides: instance });
    raw.manifest.pages[0]!.ordered_root_ids.push(file.instance.id);
  }
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

describe("a variable a variant or an instance holds", () => {
  it.each(file.cases)("cannot be deleted under it: $why", (entry) => {
    const { token } = entry;
    const document = read(entry);
    const store = new DocumentStore({ document });
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DeleteToken", id: parseId(token) }] });
    const name = document.tokens.find((item) => item.id.value === token)!.name;
    const place = entry.instance ? "one" : "Card (variant)";
    expect(result.ok ? "applied" : [result.error.code, result.error.message]).toEqual(["TOKEN_IN_USE", `Token '${name}' is still used by: ${place}`]);
    const graph = documentDependencyGraph(document);
    if (entry.instance) expect(graph.tokens_to_instances[token]).toEqual(["one"]);
    else expect(graph.tokens_to_components[token]).toEqual(["card"]);
  });
});
