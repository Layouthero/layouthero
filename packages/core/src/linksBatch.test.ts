import { describe, expect, it } from "vitest";
import shared from "./__fixtures__/links-batch-cases.json";
import nest from "./__fixtures__/links-nest-cases.json";
import { DocumentStore, nestedLinks, parseDocumentJson, type Operation } from "./index";

/** The shared cases are written as the engine reads them; this makes the same command for this core. */
function tsValue(key: string, value: unknown): unknown {
  if (typeof value === "string" && /^(?:id|page_id|instance_id|component_id|parent_id|root_node_id|component_ref)$/.test(key)) return { value };
  if (key === "children" && Array.isArray(value)) return value.map((id) => ({ value: id as string }));
  if (key === "paint") return typeof value === "string" ? { kind: value } : { kind: "solid", ...(value as { solid: object }).solid };
  if (key === "layout" && typeof value === "string") return { kind: value };
  if (Array.isArray(value)) return value.map((item) => tsValue("", item));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([inner, item]) => [inner, tsValue(inner, item)]));
}

const operation = (wire: object): Operation => {
  const [kind, body] = Object.entries(wire)[0]!;
  return { kind, ...(tsValue("", body) as object) } as Operation;
};

function store(document: object = shared.document): DocumentStore {
  const parsed = parseDocumentJson(JSON.stringify(document));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return new DocumentStore({ document: parsed.value });
}

describe("links judged over the whole batch, shared with the engine", () => {
  it.each(shared.cases as Array<{ name: string; batch: object[]; expected: string; nested?: string[][] }>)("$expected: $name", ({ batch, expected, nested }) => {
    const target = store();
    const result = target.applyBatch({ expected_revision: target.getRevision(), operations: batch.map(operation) });
    expect(result.ok ? "applied" : "refused", result.ok ? "" : result.error.message).toBe(expected);
    for (const [outer, inner] of nested ?? []) expect(nestedLinks(target.current)).toContainEqual({ outer, inner });
  });
});

describe("a link put around linked text, shared with the engine", () => {
  it.each(nest.cases as unknown as Array<{ name: string; batch: object[]; expected: string; nested?: object[] }>)("$expected: $name", ({ batch, expected, nested }) => {
    const target = store(nest.document);
    const result = target.applyBatch({ expected_revision: target.getRevision(), operations: batch.map(operation) });
    expect(result.ok ? "applied" : "refused", result.ok ? "" : result.error.message).toBe(expected);
    for (const pair of nested ?? []) expect(nestedLinks(target.current)).toContainEqual(pair);
  });
});
