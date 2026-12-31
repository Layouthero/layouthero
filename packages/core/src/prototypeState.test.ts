// Prototype variant changes and transitions (prototype.3): keys, gate, validation, diagnostics.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  SUPPORTED_FORMAT_FEATURES,
  computeRequiredFeatures,
  createPrototypeLinkBatch,
  packArchive,
  parseDocumentJson,
  parseId,
  prototypeDiagnostics,
  toJson,
  unpackArchiveBytes,
  type Batch,
  type Component,
  type Document,
  type Node,
  type Operation,
  type PrototypeLinkInput,
} from "./index";
import { withoutLayer } from "./danglingFixture";

function makeNode(id: string, kind: Node["kind"], parent: string | null, children: string[] = []): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
    paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null,
  };
}

function component(id: string, axis: string): Component {
  return {
    id: parseId(id), name: id, root_node_id: parseId(`${id}-root`), nodes: [makeNode(`${id}-root`, "frame", null)],
    overrides_whitelist: [],
    variant_axes: [{ name: axis, values: ["off", "on"], default_value: "off" }],
    variants: [
      { combination: { [axis]: "off" }, properties: {} },
      { combination: { [axis]: "on" }, properties: {} },
    ],
  };
}

/** Frame fa holds btn and the instance `sw`; frame fb holds the instance `other`. */
function makeDoc(): Document {
  const instance = (id: string, parent: string) => ({ ...makeNode(id, "instance", parent), component_ref: parseId("toggle") });
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-st"), project_id: parseId("proj-st"), title: "State",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{
        id: parseId("page-1"), name: "Page 1",
        nodes: [
          makeNode("fa", "frame", null, ["btn", "sw"]), makeNode("btn", "rect", "fa"), instance("sw", "fa"),
          makeNode("fb", "frame", null, ["other"]), instance("other", "fb"),
        ],
        ordered_root_ids: [parseId("fa"), parseId("fb")],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [component("toggle", "state"), component("plain", "size")],
  };
}

const PAGE = parseId("page-1");
const DISSOLVE = { kind: "dissolve", duration_ms: 200, easing: "ease_in_out" } as const;
const change = (instance: string, values: Record<string, string>) => ({
  action: "set_variant" as const,
  variantChange: { instance_node_id: parseId(instance), values },
});

function add(store: DocumentStore, id: string, source: string, target: string, extra: Partial<PrototypeLinkInput> = {}) {
  return store.applyBatch(
    createPrototypeLinkBatch(store.getDocument(), PAGE, {
      id: parseId(id), sourceNodeId: parseId(source), trigger: "click", targetFrameId: parseId(target), ...extra,
    }),
  );
}

function apply(store: DocumentStore, operation: Operation) {
  return store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: [operation] });
}

function stateStore(): DocumentStore {
  const store = new DocumentStore({ document: makeDoc() });
  expect(add(store, "flip", "btn", "fa", { ...change("sw", { state: "on" }), transition: DISSOLVE }).ok).toBe(true);
  return store;
}

const codes = (document: Document) =>
  prototypeDiagnostics(document.manifest.pages[0]!, document.components)
    .filter((entry) => entry.code !== "no_start_frame")
    .map((entry) => entry.code);

describe("prototype.3 gate", () => {
  it("is separate from prototype.2 and declared only when the new keys are used", () => {
    expect(SUPPORTED_FORMAT_FEATURES).toContain("prototype.3");
    const plain = new DocumentStore({ document: makeDoc() });
    expect(add(plain, "nav", "btn", "fb").ok).toBe(true);
    expect(computeRequiredFeatures(plain.getDocument())).toEqual(expect.not.arrayContaining(["prototype.3"]));
    expect(toJson(plain.getDocument())).not.toMatch(/required_features|transition|variant_change/);

    const overlay = new DocumentStore({ document: makeDoc() });
    expect(add(overlay, "o", "btn", "fb", { action: "open_overlay", overlay: { modal: true, position: "top" } }).ok).toBe(true);
    expect(JSON.parse(toJson(overlay.getDocument())).manifest.required_features).toEqual(["prototype.2"]);

    const fade = new DocumentStore({ document: makeDoc() });
    expect(add(fade, "nav", "btn", "fb", { transition: DISSOLVE }).ok).toBe(true);
    expect(JSON.parse(toJson(fade.getDocument())).manifest.required_features).toEqual(["prototype.3"]);

    const both = new DocumentStore({ document: makeDoc() });
    expect(
      add(both, "o", "btn", "fb", { action: "open_overlay", overlay: { modal: true, position: "top" }, transition: DISSOLVE }).ok,
    ).toBe(true);
    expect(JSON.parse(toJson(both.getDocument())).manifest.required_features).toEqual(["prototype.2", "prototype.3"]);

    const wire = JSON.parse(toJson(stateStore().getDocument()));
    expect(wire.manifest.format_version).toBe(1);
    expect(wire.manifest.required_features).toEqual(["prototype.3"]);
    expect(wire.manifest.pages[0].prototype.links).toEqual([
      { id: "flip", source_node_id: "btn", trigger: "click", target_frame_id: "fa", action: "set_variant",
        variant_change: { instance_node_id: "sw", values: { state: "on" } },
        transition: { kind: "dissolve", duration_ms: 200, easing: "ease_in_out" } },
    ]);
  });

  it("round trips through JSON and a project archive with the same bytes", async () => {
    const text = toJson(stateStore().getDocument());
    const parsed = parseDocumentJson(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(toJson(parsed.value)).toBe(text);
    const wire = JSON.parse(text);
    const packed = await packArchive({ document: wire, assets: {}, manifest: { assets: {} } });
    expect(packed.errors).toEqual([]);
    expect(packed.archive?.manifest.required_features).toEqual(expect.arrayContaining(["prototype.1", "prototype.3"]));
    const unpacked = await unpackArchiveBytes(packed.bytes!);
    expect(unpacked.errors).toEqual([]);
    expect(JSON.stringify(unpacked.archive?.document)).toBe(JSON.stringify(wire));
  });

  it("undo and redo restore the exact bytes", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const before = toJson(store.getDocument());
    expect(add(store, "flip", "btn", "fa", { ...change("sw", { state: "on" }), transition: DISSOLVE }).ok).toBe(true);
    const after = JSON.parse(toJson(store.getDocument())).manifest.pages;
    expect(store.undo({ expected_revision: store.getDocument().manifest.revision }).ok).toBe(true);
    expect(JSON.parse(toJson(store.getDocument())).manifest.pages).toEqual(JSON.parse(before).manifest.pages);
    expect(toJson(store.getDocument())).not.toMatch(/required_features/);
    expect(store.redo({ expected_revision: store.getDocument().manifest.revision }).ok).toBe(true);
    expect(JSON.parse(toJson(store.getDocument())).manifest.pages).toEqual(after);
  });
});

describe("validation of set_variant and transition", () => {
  const values = { instance_node_id: "sw", values: { state: "on" } };
  const bad: Array<[string, Record<string, unknown>]> = [
    ["set_variant without variant_change", { action: "set_variant" }],
    ["variant_change without set_variant", { variant_change: values }],
    ["empty values", { action: "set_variant", variant_change: { instance_node_id: "sw", values: {} } }],
    ["non-string value", { action: "set_variant", variant_change: { instance_node_id: "sw", values: { state: 1 } } }],
    ["unknown variant_change key", { action: "set_variant", variant_change: { ...values, extra: 1 } }],
    ["wrong target", { action: "set_variant", variant_change: values, target_frame_id: "fb" }],
    ["unknown kind", { transition: { ...DISSOLVE, kind: "slide" } }],
    ["too short", { transition: { ...DISSOLVE, duration_ms: 99 } }],
    ["too long", { transition: { ...DISSOLVE, duration_ms: 1001 } }],
    ["fractional", { transition: { ...DISSOLVE, duration_ms: 150.5 } }],
    ["unknown easing", { transition: { ...DISSOLVE, easing: "bounce" } }],
    ["unknown transition key", { transition: { ...DISSOLVE, delay: 1 } }],
  ];

  it.each(bad)("command and load reject: %s", (_name, patch) => {
    const store = new DocumentStore({ document: makeDoc() });
    const before = toJson(store.getDocument());
    const { target_frame_id: target = "fa", ...keys } = patch;
    const commandKeys = structuredClone(keys) as { variant_change?: { instance_node_id: unknown } };
    if (commandKeys.variant_change) commandKeys.variant_change.instance_node_id = parseId("sw");
    const batch: Batch = {
      expected_revision: store.getDocument().manifest.revision,
      operations: [{
        kind: "CreatePrototypeLink", page_id: PAGE, id: parseId("l1"), source_node_id: parseId("btn"),
        trigger: "click", target_frame_id: parseId(target as string), ...commandKeys,
      } as never],
    };
    expect(store.applyBatch(batch).ok).toBe(false);
    expect(toJson(store.getDocument())).toBe(before);

    const wire = JSON.parse(before);
    wire.manifest.pages[0].prototype = {
      links: [{ id: "l1", source_node_id: "btn", trigger: "click", target_frame_id: target, ...keys }],
    };
    expect(parseDocumentJson(JSON.stringify(wire)).ok).toBe(false);
  });

  it.each([100, 1000])("accepts a %i ms transition", (duration) => {
    const store = new DocumentStore({ document: makeDoc() });
    expect(add(store, "nav", "btn", "fb", { transition: { ...DISSOLVE, duration_ms: duration } }).ok).toBe(true);
  });

  it.each([
    ["a missing instance", "nope", { state: "on" }],
    ["a layer that is not an instance", "btn", { state: "on" }],
    ["an instance in another frame", "other", { state: "on" }],
    ["a missing axis", "sw", { size: "on" }],
    ["a missing value", "sw", { state: "maybe" }],
  ])("the command refuses %s", (_name, instance, values) => {
    const store = new DocumentStore({ document: makeDoc() });
    expect(add(store, "l1", "btn", "fa", change(instance, values as Record<string, string>)).ok).toBe(false);
  });
});

describe("a broken variant_change is a diagnostic, not a load error", () => {
  const broken = (operation: Operation, expected: string) => {
    const store = stateStore();
    expect(codes(store.getDocument())).toEqual([]);
    const result = apply(store, operation);
    expect(result.ok).toBe(true);
    expect(codes(store.getDocument())).toContain(expected);
    const parsed = parseDocumentJson(toJson(store.getDocument()));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.manifest.pages[0]!.prototype!.links[0]!.variant_change).toBeDefined();
    expect(store.undo({ expected_revision: store.getDocument().manifest.revision }).ok).toBe(true);
    expect(codes(store.getDocument())).toEqual([]);
  };

  it("an instance gone from an older file", () => {
    const old = withoutLayer(stateStore().getDocument(), "sw");
    expect(codes(old)).toContain("variant_instance_missing");
    const parsed = parseDocumentJson(toJson(old));
    expect(parsed.ok).toBe(true);
  });

  it("component swap", () =>
    broken(
      { kind: "SwapInstance", instance_id: parseId("sw"), target_component_id: parseId("plain"), confirm: true },
      "variant_axis_missing",
    ));

  it("variant value rename", () =>
    broken(
      {
        kind: "UpdateComponent",
        id: parseId("toggle"),
        patch: {
          variant_axes: [{ name: "state", values: ["off", "active"], default_value: "off" }],
          variants: [
            { combination: { state: "off" }, properties: {} },
            { combination: { state: "active" }, properties: {} },
          ],
        },
      },
      "variant_value_missing",
    ));

  it("variant axis rename", () =>
    broken(
      {
        kind: "UpdateComponent",
        id: parseId("toggle"),
        patch: {
          variant_axes: [{ name: "mode", values: ["off", "on"], default_value: "off" }],
          variants: [
            { combination: { mode: "off" }, properties: {} },
            { combination: { mode: "on" }, properties: {} },
          ],
        },
      },
      "variant_axis_missing",
    ));

  it("detach", () => broken({ kind: "DetachInstance", instance_id: parseId("sw") }, "variant_not_instance"));

  it("the instance moved out of the source's frame", () =>
    broken({ kind: "MoveNode", id: parseId("sw"), parent_id: parseId("fb") }, "variant_instance_outside"));

  it("retargets when the source moves to another frame", () => {
    const store = stateStore();
    expect(apply(store, { kind: "MoveNode", id: parseId("btn"), parent_id: parseId("fb") }).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.prototype!.links[0]!.target_frame_id.value).toBe("fb");
    expect(parseDocumentJson(toJson(store.getDocument())).ok).toBe(true);
  });
});
