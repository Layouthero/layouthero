import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/export-settings-cases.json";
import {
  DocumentStore,
  exportPresetsError,
  exportRowsError,
  normalizedExportPresets,
  normalizedExportRows,
  FORMAT_VERSION,
  parseId,
  type Document,
  type ExportPreset,
  type ExportRow,
  type Node,
  type Operation,
} from "./index";

const withIds = (presets: unknown): ExportPreset[] => (presets as { id: string; name: string; rows: ExportRow[] }[]).map((preset) => ({ ...preset, id: { value: preset.id } }));
const plainIds = (presets: readonly ExportPreset[]) => presets.map((preset) => ({ ...preset, id: preset.id.value }));

describe("export rows and presets, the shared cases", () => {
  for (const item of cases.rows) {
    it(`rows: ${item.name}`, () => {
      const problem = exportRowsError(item.rows);
      if ("error" in item) expect(problem).toContain(item.error);
      else {
        expect(problem).toBeNull();
        expect(normalizedExportRows(item.rows as ExportRow[])).toStrictEqual(item.written);
      }
    });
  }
  for (const item of cases.presets) {
    it(`presets: ${item.name}`, () => {
      const problem = exportPresetsError(item.presets);
      if ("error" in item) expect(problem).toContain(item.error);
      else {
        expect(problem).toBeNull();
        expect(plainIds(normalizedExportPresets(withIds(item.presets)))).toStrictEqual(item.written ?? item.presets);
      }
    });
  }
});

interface Step {
  do: "layer_rows" | "area_rows" | "presets" | "undo";
  rows?: unknown;
  presets?: unknown;
  error?: string;
}

const layer: Node = {
  id: parseId("layer-1"),
  kind: "rect",
  name: "Layer",
  parent_id: null,
  children: [],
  visible: true,
  locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  layout: { kind: "none" },
  size_mode: ["fixed", "fixed"],
  min: [0, 0],
  max: [10000, 10000],
  paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
  asset_ref: null,
  component_ref: null,
  overrides: {},
  semantic_role: null,
};

/** A page with one layer and one export area. */
function start() {
  const store = new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION,
        document_id: parseId("doc-1"),
        project_id: parseId("proj-1"),
        title: "Export rows",
        created_at: "2026-12-19T00:00:00Z",
        updated_at: "2026-12-19T00:00:00Z",
        pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [layer], ordered_root_ids: [layer.id] }],
        active_branch: null,
        revision: 1,
      },
      tokens: [],
      components: [],
    },
  });
  const page = parseId("page-1");
  const area = parseId("area-1");
  const made = apply(store, { kind: "CreateExportArea", id: area, page_id: page, name: "Area", rect: { x: 0, y: 0, width: 100, height: 100 } });
  expect(made.ok, JSON.stringify(made)).toBe(true);
  return { store, page, layer: layer.id, area };
}

function apply(store: DocumentStore, operation: Operation) {
  return store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
}

describe("export commands, the shared cases", () => {
  for (const item of cases.commands) {
    it(item.name, () => {
      const { store, page, layer, area } = start();
      for (const step of item.steps as Step[]) {
        if (step.do === "undo") {
          expect(store.undo().ok).toBe(true);
          continue;
        }
        const before = JSON.stringify(store.current);
        const rows = step.rows as ExportRow[] | null;
        const result = apply(
          store,
          step.do === "layer_rows"
            ? { kind: "UpdateNode", id: layer, patch: { export_settings: rows } }
            : step.do === "area_rows"
              ? { kind: "UpdateExportArea", page_id: page, id: area, patch: { export_settings: rows } }
              : { kind: "SetExportPresets", presets: withIds(step.presets) },
        );
        if (step.error === undefined) expect(result.ok, JSON.stringify(result)).toBe(true);
        else {
          expect(result.ok).toBe(false);
          expect(result.ok ? "" : result.error.message).toContain(step.error);
          expect(JSON.stringify(store.current)).toBe(before);
        }
      }
      const document: Document = store.current;
      const shown = document.manifest.pages[0]!;
      expect(shown.nodes[0]!.export_settings ?? null).toStrictEqual(item.after.layer);
      expect(shown.export_areas![0]!.export_settings ?? null).toStrictEqual(item.after.area);
      expect(document.export_presets ? plainIds(document.export_presets) : null).toStrictEqual(item.after.presets);
    });
  }
});
