// The core has no interface language: what it says, and what it writes into a document when the
// caller gives no words of its own, is English.
import { describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  analyzeNodeLayoutDiagnostics,
  compareLibraryToCode,
  computeColumnGridMetrics,
  createEmptyBrief,
  createExportAreaCommand,
  importSystemClipboard,
  nextExportAreaName,
  parseId,
  planClipboardPaste,
  planExportAreaTargets,
  planSystemClipboardPaste,
  sanitizeExportAreaFileBase,
  serializeClipboard,
  updateExportAreaCommand,
  type Document,
  type Node,
} from "./index";

const POLISH = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]|\b(Nie|nie|Strona|Tekst|Obraz|kopia|Brak|brak|Cel)\b/;

function node(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}

function documentWith(nodes: Node[]): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-12-24T00:00:00Z", updated_at: "2026-12-24T00:00:00Z", active_branch: null, revision: 1,
      pages: [{ id: parseId("page"), name: "P", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
    },
    tokens: [],
    components: [],
  };
}

const english = (texts: readonly (string | undefined)[]) => {
  for (const text of texts) {
    expect(text).toBeTruthy();
    expect(text).not.toMatch(POLISH);
  }
};

describe("the core speaks English", () => {
  const document = documentWith([node("frame", { locked: true })]);
  const payload = serializeClipboard(document, "page", ["frame"]);
  const message = (result: { ok: boolean; message?: string; error?: string }) => result.message ?? result.error;

  it("says in English why it cannot paste, place a grid or make an export area", () => {
    english([
      message(planClipboardPaste({ document, pageId: "nowhere", payload })),
      message(planClipboardPaste({ document, pageId: "page", payload, parentId: "nothing" })),
      message(planClipboardPaste({ document, pageId: "page", payload, parentId: "frame" })),
      message(planSystemClipboardPaste({ document, pageId: "page", entries: [] })),
      message(computeColumnGridMetrics(0, { count: 4, margin: 0, gutter: 0 })),
      message(computeColumnGridMetrics(100, { count: 0, margin: 0, gutter: 0 })),
      message(computeColumnGridMetrics(10, { count: 12, margin: 4, gutter: 4 })),
      message(createExportAreaCommand({ document, pageId: "nowhere", rect: { x: 0, y: 0, width: 1, height: 1 } })),
      message(createExportAreaCommand({ document, pageId: "page", rect: { x: 0, y: 0, width: 0, height: 1 } })),
    ]);
  });

  it("describes layout problems in English", () => {
    const wrong = documentWith([node("a", { min: [500, 500], max: [10, 10] })]);
    english(analyzeNodeLayoutDiagnostics(wrong, "page", "a", null).map((diag) => diag.message));
    const report = compareLibraryToCode(document, null);
    expect(report.ok).toBe(true);
    if (report.ok) english([report.value.message ?? undefined]);
    english([createEmptyBrief("").title]);
  });

  it("names what it makes in English, or in the words the caller gives", async () => {
    const imported = await importSystemClipboard([{ kind: "text", mime: "text/plain", text: "Hello" }]);
    expect(imported.accepted.map((entry) => entry.name)).toEqual(["Text"]);
    const given = await importSystemClipboard([{ kind: "text", mime: "text/plain", text: "Hello" }], { labels: { text: "Tekst", image: "Obraz" } });
    expect(given.accepted.map((entry) => entry.name)).toEqual(["Tekst"]);
    const blank = imported.accepted.map((entry) => ({ ...entry, name: "" }));
    const names = (result: ReturnType<typeof planSystemClipboardPaste>) =>
      result.ok ? result.operations.flatMap((op) => (op.kind === "CreateNode" ? [op.node.name] : [])) : [];
    expect(names(planSystemClipboardPaste({ document, pageId: "page", entries: blank }))).toEqual(["Text 1"]);
    expect(names(planSystemClipboardPaste({ document, pageId: "page", entries: blank, labels: { text: "Tekst", image: "Obraz" } }))).toEqual(["Tekst 1"]);
  });

  it("names export areas and their files in English, or in the word the caller gives", () => {
    expect(nextExportAreaName(document, "page")).toBe("Area 1");
    expect(nextExportAreaName(document, "page", "Obszar")).toBe("Obszar 1");
    expect(sanitizeExportAreaFileBase("!!!")).toBe("area");
    const made = createExportAreaCommand({ document, pageId: "page", rect: { x: 0, y: 0, width: 10, height: 10 } });
    expect(made.ok && JSON.stringify(made.batch)).toContain("Area 1");
    const withArea = documentWith([]);
    withArea.manifest.pages[0]!.export_areas = [{ id: parseId("area"), name: "Hero", rect: { x: 0, y: 0, width: 10, height: 10 } }];
    english([
      message(updateExportAreaCommand({ document: withArea, pageId: "page", areaId: "area" })),
      message(planExportAreaTargets({ document: withArea, pageId: "page", scale: 1, areaIds: ["missing"] })),
    ]);
  });
});
