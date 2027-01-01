import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/site-files-cases.json";
import { DocumentStore, parseDocumentJson, toJson, type Document, type Operation } from "./index";

function build(case_: (typeof cases.commands)[number]): Document {
  const raw = {
    manifest: {
      format_version: 1,
      document_id: "doc-1",
      project_id: "proj-1",
      title: "T",
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      active_branch: null,
      revision: 1,
      ...(case_.initial_site ? { site: case_.initial_site } : {}),
      pages: cases.base.pages.map((page) => ({ id: page.id, name: page.name, nodes: [], ordered_root_ids: [] })),
    },
    tokens: [],
    components: [],
  };
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

function toOperation(raw: Record<string, Record<string, unknown>>): Operation {
  const [kind, body] = Object.entries(raw)[0]!;
  if (kind === "PutSiteFile") return { kind: "PutSiteFile", path: body.path as string, text: body.text as string };
  if (kind === "DeleteSiteFile") return { kind: "DeleteSiteFile", path: body.path as string };
  throw new Error(`unknown ${kind}`);
}

describe("the shared site files commands", () => {
  it("runs every case and undoes/redoes cleanly", () => {
    expect(cases.commands.length).toBeGreaterThanOrEqual(14);
    for (const case_ of cases.commands) {
      const store = new DocumentStore({ document: build(case_) });
      const before = toJson(store.current);
      const result = store.applyBatch({
        expected_revision: store.current.manifest.revision,
        operations: case_.operations.map((op) => toOperation(op as never)),
      });
      expect(result.ok, case_.name).toBe(case_.ok);
      if (!result.ok) {
        expect(result.error.message, case_.name).toContain(case_.error_contains ?? "");
        expect(toJson(store.current), case_.name).toBe(before);
        continue;
      }
      expect(store.current.manifest.site ?? null, case_.name).toEqual(case_.expect_site ?? null);
      const after = toJson(store.current);
      expect(store.undo().ok, `${case_.name} undo`).toBe(true);
      expect(store.current.manifest.site ?? null, `${case_.name} undo site`).toEqual(case_.initial_site ?? null);
      expect(store.redo().ok, `${case_.name} redo`).toBe(true);
      expect(store.current.manifest.site ?? null, `${case_.name} redo site`).toEqual(case_.expect_site ?? null);
      expect(store.current.manifest.revision).toBeGreaterThan(1);
      expect(after).toBeDefined();
    }
  });
});
