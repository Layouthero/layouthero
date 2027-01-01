import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/site-search-cases.json";
import { DocumentStore, parseDocumentJson, toJson, type Document, type Operation } from "./index";

const frameNode = (id: string, parent_id: string | null, semantic_role: string | null) => ({ id, kind: "frame", name: id, parent_id, children: id === "secret" ? ["inside"] : [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: "none", asset_ref: null, component_ref: null, overrides: {}, semantic_role });
const NODES: Record<string, unknown[]> = {
  "page-1": [],
  "page-2": [
    frameNode("hero", null, null),
    { id: "shape", kind: "rect", name: "shape", parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: "none", asset_ref: null, component_ref: null, overrides: {}, semantic_role: null },
    frameNode("secret", null, "private"),
    frameNode("inside", "secret", null),
  ],
  "page-3": [],
};
const COMPONENTS = [{ id: "comp-1", name: "Comp", root_node_id: "comp-frame", nodes: [frameNode("comp-frame", null, null)], overrides_whitelist: [] }];

function build(case_: (typeof cases.commands)[number]): Document {
  const raw = {
    manifest: {
      format_version: 1, document_id: "doc-1", project_id: "proj-1", title: "T",
      created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z", active_branch: null, revision: 1,
      ...(case_.initial_site ? { site: case_.initial_site } : {}),
      pages: cases.base.pages.map((page) => ({
        id: page.id, name: page.name, nodes: NODES[page.id] ?? [], ordered_root_ids: (NODES[page.id] ?? []).filter((node) => (node as { parent_id: unknown }).parent_id === null).map((node) => (node as { id: string }).id),
        ...(case_.initial_web[page.id as keyof typeof case_.initial_web] ? { web: case_.initial_web[page.id as keyof typeof case_.initial_web] } : {}),
      })),
    },
    tokens: [], components: COMPONENTS,
  };
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

function toOperation(raw: Record<string, Record<string, unknown>>): Operation {
  const [kind, body] = Object.entries(raw)[0]!;
  if (kind === "SetSite") return { kind: "SetSite", patch: body.patch as never };
  if (kind === "SetPageWeb") {
    const patch = JSON.parse(JSON.stringify(body.patch)) as Record<string, unknown>;
    if (patch.image && typeof patch.image === "object" && !Array.isArray(patch.image) && typeof (patch.image as Record<string, unknown>).node_id === "string") {
      (patch.image as Record<string, unknown>).node_id = { value: (patch.image as Record<string, unknown>).node_id };
    }
    return { kind: "SetPageWeb", id: { value: body.id as string }, patch: patch as never };
  }
  throw new Error(`unknown ${kind}`);
}

describe("the shared site search commands", () => {
  it("runs every case", () => {
    expect(cases.commands.length).toBeGreaterThanOrEqual(40);
    for (const case_ of cases.commands) {
      const store = new DocumentStore({ document: build(case_) });
      const before = toJson(store.current);
      const result = store.applyBatch({ expected_revision: store.current.manifest.revision, operations: case_.operations.map((op) => toOperation(op as never)) });
      expect(result.ok, case_.name).toBe(case_.ok);
      if (!result.ok) {
        expect(result.ok ? "" : result.error.message, case_.name).toContain(case_.error_contains ?? "");
        expect(toJson(store.current), case_.name).toBe(before);
        continue;
      }
      const doc = store.current;
      expect(doc.manifest.site ?? null, case_.name).toEqual(case_.expect_site ?? null);
      if (case_.expect_web) {
        for (const page of doc.manifest.pages) {
          expect(page.web ?? null, `${case_.name} ${page.id.value}`).toEqual((case_.expect_web as Record<string, unknown>)[page.id.value] ?? null);
        }
      }
    }
  });
});
