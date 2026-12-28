// V5-F14: export rows and presets are keys that many hand-kept lists could forget. Each way a layer or a design is
// copied, taken back or filled has them.
import { describe, expect, it } from "vitest";
import {
  computeRequiredFeatures,
  fromJson,
  planExportAreaTargets,
  pictureFileName,
  DocumentStore,
  EXPORT_SETTINGS_FEATURE,
  FORMAT_VERSION,
  parseClipboardPayload,
  parseId,
  planClipboardPaste,
  planExportAll,
  serializeClipboard,
  serializeClipboardPayload,
  toJson,
  type Document,
  type Node,
  type Operation,
} from "./index";

const id = parseId;
const PAGE = id("page-1");

function node(name: string, parent: string | null = null, extra: Partial<Node> = {}): Node {
  return {
    id: id(name), kind: "rect", name, parent_id: parent ? id(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null,
    ...extra,
  };
}

const EMPTY: Document = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("proj"), title: "Paths",
    created_at: "2026-12-19T00:00:00Z", updated_at: "2026-12-19T00:00:00Z",
    pages: [{ id: PAGE, name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
  },
  tokens: [],
  components: [],
};

function store(operations: Operation[], document: Document = EMPTY): DocumentStore {
  const made = new DocumentStore({ document });
  for (const operation of operations) apply(made, operation);
  return made;
}
function apply(target: DocumentStore, ...operations: Operation[]): void {
  const result = target.applyBatch({ expected_revision: target.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}

const PRESET: Operation = { kind: "SetExportPresets", presets: [{ id: id("p"), name: "Web", rows: [{ format: "webp" }] }] };
const card = (): Operation => ({ kind: "CreateNode", node: node("card"), page_id: PAGE });
const rows: Operation = { kind: "UpdateNode", id: id("card"), patch: { export_settings: [{ format: "pdf", suffix: "-print" }] } };
const nodes = (document: Document) => document.manifest.pages[0]!.nodes;

describe("export rows and presets", () => {
  it("are taken back and put again by undo and redo, leaving no key behind", () => {
    const made = store([card(), { kind: "CreateExportArea", page_id: PAGE, id: id("a"), name: "A", rect: { x: 0, y: 0, width: 5, height: 5 } }]);
    const plain = made.getDocument();
    apply(made, rows, PRESET, { kind: "UpdateExportArea", page_id: PAGE, id: id("a"), patch: { export_settings: [{}] } });
    const written = made.getDocument();
    expect(made.undo().ok).toBe(true);
    const back = JSON.parse(toJson(made.getDocument()));
    const before = JSON.parse(toJson(plain));
    delete back.manifest.revision;
    delete before.manifest.revision;
    delete back.manifest.updated_at;
    delete before.manifest.updated_at;
    expect(back).toEqual(before);
    expect(made.redo().ok).toBe(true);
    expect(nodes(made.getDocument())[0]!.export_settings).toEqual(nodes(written)[0]!.export_settings);
    expect(made.getDocument().export_presets).toEqual(written.export_presets);
    expect(made.getDocument().manifest.pages[0]!.export_areas![0]!.export_settings).toEqual([{}]);
  });

  it("go with a duplicate in the same design, as a list of its own", () => {
    const made = store([card(), rows]);
    const parsed = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(made.getDocument(), "page-1", ["card"])));
    if (!parsed.ok) throw new Error(parsed.message);
    const plan = planClipboardPaste({ document: made.getDocument(), pageId: "page-1", payload: parsed.payload });
    if (!plan.ok) throw new Error(plan.message);
    apply(made, ...plan.operations);
    const [first, second] = nodes(made.getDocument());
    expect(second!.export_settings).toEqual(first!.export_settings);
    expect(second!.export_settings).not.toBe(first!.export_settings);
    expect(planExportAll(made.getDocument()).map((entry) => entry.path)).toHaveLength(2);
    expect(computeRequiredFeatures(made.getDocument())).toContain(EXPORT_SETTINGS_FEATURE);
  });

  it("are exported of a layer put into a slot of an instance", () => {
    const made = store([
      {
        kind: "CreateComponent",
        component: {
          id: id("box"), name: "box", root_node_id: id("box-root"), overrides_whitelist: ["name"],
          slots: [{ id: "body", name: "body", node_id: id("box-body"), allowed_kinds: ["rect"] }],
          nodes: [node("box-root", null, { kind: "frame", children: [id("box-body")] }), node("box-body", "box-root", { kind: "frame" })],
        },
      },
      { kind: "CreateInstance", id: id("use"), component_id: id("box"), page_id: PAGE },
      { kind: "CreateNode", node: node("filled", "use", { slot: "body", export_settings: [{ suffix: "-slot" }] }), page_id: PAGE },
    ]);
    expect(planExportAll(made.getDocument()).map((entry) => entry.path)).toEqual(["filled-slot.png"]);
  });
});

describe("a design that uses nothing of this", () => {
  const made = store([card(), { kind: "CreateExportArea", page_id: PAGE, id: id("a"), name: "Hero (dark)", rect: { x: 0, y: 0, width: 5, height: 5 } }]).getDocument();

  it("keeps its bytes and names no new feature", () => {
    const json = toJson(made);
    expect(json).not.toMatch(/export_settings|export_presets/);
    expect(toJson(fromJson(json))).toBe(json);
    expect(computeRequiredFeatures(made)).not.toContain(EXPORT_SETTINGS_FEATURE);
  });

  it("keeps the file names of its pictures and areas", () => {
    // As the line before wrote them, for names with no slash and no reserved word of Windows.
    const names: Array<[string, string]> = [["Card", "Card.png"], ["Zażółć gęślą", "Zażółć_gęślą.png"], ["Hero (dark) #2", "Hero_dark_2.png"], ["***", "picture.png"], ["a".repeat(80), `${"a".repeat(60)}.png`]];
    for (const [name, file] of names) expect(pictureFileName(name, "png", [])).toBe(file);
    expect(pictureFileName("icon", "png", ["Icon.png"])).toBe("icon-2.png");
    const planned = planExportAreaTargets({ document: made, pageId: "page-1", scale: 1 });
    expect(planned.ok && planned.targets.map((target) => target.fileName)).toEqual(["Hero_dark.png"]);
  });
});
