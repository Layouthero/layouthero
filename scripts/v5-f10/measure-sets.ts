// V5-F10 (0.3.4): what a set of variants costs at its limits, in the core. Times a change of the variant through the
// validated store, the same kind of change on the same document without its set, and the questions the panel asks
// when it opens. The numbers behind MAX_SET_MEMBERS and MAX_SET_LAYERS.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v5-f10/measure-sets.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/measure-sets.js [members] [layers per variant]
import {
  DocumentStore,
  FORMAT_VERSION,
  MAX_SET_LAYERS,
  MAX_SET_MEMBERS,
  PINNED_FONT_ID,
  componentSetsIssue,
  nearestMember,
  parseId,
  resolveInstance,
  setOfComponent,
  toJson,
  type Component,
  type ComponentSet,
  type Document,
  type Node,
  type Operation,
} from "../../packages/core/src/index";

const MEMBERS = Number(process.argv[2] ?? MAX_SET_MEMBERS);
const LAYERS = Number(process.argv[3] ?? Math.floor(MAX_SET_LAYERS / MEMBERS));
const RUNS = 15;

const node = (id: string, kind: Node["kind"], parent: string | null, more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id.replace(/^v\d+-/, ""), parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 120, height: 20, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
});

function variant(index: number): Component {
  const prefix = `v${index}`;
  const layers = Array.from({ length: LAYERS - 1 }, (_, at) =>
    node(`${prefix}-l${at}`, "text", `${prefix}-root`, { text: { characters: "Button", font_size: 14, font_id: PINNED_FONT_ID } }));
  return {
    id: parseId(prefix), name: prefix, root_node_id: parseId(`${prefix}-root`), overrides_whitelist: [],
    nodes: [node(`${prefix}-root`, "frame", null, { children: layers.map((layer) => layer.id) }), ...layers],
    properties: [{ id: "caption", name: "Caption", type: "text", default: "Button", targets: [`${prefix}-l0.text.characters`] }],
  };
}

// Three axes of different lengths, as large sets tend to be: two values, then five, then the rest.
const third = Math.ceil(MEMBERS / 10);
const valuesAt = (index: number) => [`State ${index % 2}`, `Tone ${Math.floor(index / 2) % 5}`, `Size ${Math.floor(index / 10)}`];
const set: ComponentSet = {
  id: parseId("set"), name: "Button",
  axes: [
    { name: "State", values: ["State 0", "State 1"] },
    { name: "Tone", values: [0, 1, 2, 3, 4].map((i) => `Tone ${i}`) },
    { name: "Size", values: Array.from({ length: third }, (_, i) => `Size ${i}`) },
  ],
  members: Array.from({ length: MEMBERS }, (_, index) => ({ component_id: parseId(`v${index}`), values: valuesAt(index) })),
};

function document(sets: ComponentSet[]): Document {
  const instances = Array.from({ length: 20 }, (_, i) =>
    node(`i${i}`, "instance", null, { component_ref: parseId("v0"), overrides: { caption: `Label ${i}` } }));
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "Measure",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("page"), name: "Page", nodes: instances, ordered_root_ids: instances.map((item) => item.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: Array.from({ length: MEMBERS }, (_, index) => variant(index)), ...(sets.length > 0 ? { component_sets: sets } : {}),
  };
}

function median(run: (round: number) => void): number {
  const times = Array.from({ length: RUNS }, (_, round) => {
    const start = performance.now();
    run(round);
    return performance.now() - start;
  });
  return times.sort((a, b) => a - b)[Math.floor(RUNS / 2)]!;
}

function change(store: DocumentStore, operation: Operation): void {
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
  if (!result.ok) throw new Error(result.error.message);
}

const withSet = new DocumentStore({ document: document([set]) });
const without = new DocumentStore({ document: document([]) });
const stored = withSet.getDocument() as Document;

const variantChange = median((round) => change(withSet, { kind: "SetInstanceVariant", instance_id: parseId("i0"), variant: { State: `State ${(round + 1) % 2}` } }));
const sameOnOwnDocument = median((round) => change(without, { kind: "SetOverride", instance_id: parseId("i1"), key: "caption", value: `Round ${round}` }));
const validation = median(() => { if (componentSetsIssue([set], stored.components) !== null) throw new Error("refused"); });
// What a panel asks when it opens: the set of the instance, its drawn content, and for every value of every axis
// the variant that a click would take.
const panel = median(() => {
  const instance = stored.manifest.pages[0]!.nodes[0]!;
  const place = setOfComponent(stored.component_sets, instance.component_ref!.value)!;
  if (resolveInstance(stored, instance).resolved_nodes.length !== LAYERS) throw new Error("not resolved");
  for (const axis of place.set.axes) {
    for (const value of axis.values) {
      nearestMember(place.set, place.member.values, { [axis.name]: value });
    }
  }
});

console.log(JSON.stringify({
  members: MEMBERS, layers: MEMBERS * LAYERS, axisValues: set.axes.map((axis) => axis.values.length),
  documentBytes: toJson(stored).length,
  ms: { variantChange, anInstanceChangeWithoutSet: sameOnOwnDocument, checkOfTheSet: validation, panelQuestions: panel },
}, (_, value) => (typeof value === "number" ? Math.round(value * 10) / 10 : value)));
