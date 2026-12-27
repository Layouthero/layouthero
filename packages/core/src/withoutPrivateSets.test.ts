// 0.3.4: private layers in sets of variants. A value an instance keeps for another variant is not shown, but it is in the file.
import { describe, expect, it } from "vitest";
import {
  DocumentStore, PINNED_FONT_ID, parseDocumentJson, parseId, toJson, withoutPrivateLayers,
  type Component, type Document, type Node, type Operation,
} from "./index";
import { componentSetsIssue } from "./componentSets";

const ID = parseId;
const layer = (id: string, parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: ID(id), kind: "frame", name: id, parent_id: parent ? ID(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1e5, 1e5], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const words = (id: string, parent: string, characters: string, extra: Partial<Node> = {}): Node =>
  layer(id, parent, { kind: "text", text: { characters, font_size: 14, font_id: PINNED_FONT_ID }, ...extra });
const PRIVATE: Partial<Node> = { semantic_role: "private" };

/** A button with a label and a note. `secret` is what of it is private. */
function button(id: string, secret: "note" | "root" | "nothing", extra: Partial<Component> = {}): Component {
  return {
    id: ID(id), name: id, root_node_id: ID(`${id}-root`),
    nodes: [
      layer(`${id}-root`, null, { children: [ID(`${id}-label`), ID(`${id}-note`)], ...(secret === "root" ? PRIVATE : {}) }),
      words(`${id}-label`, `${id}-root`, "Label"),
      words(`${id}-note`, `${id}-root`, "Note", secret === "note" ? PRIVATE : {}),
    ],
    overrides_whitelist: [`${id}-label.text.characters`, `${id}-note.text.characters`],
    ...extra,
  };
}

function file(components: Component[], overrides: Record<string, unknown>, extra: Partial<Node> = {}): Document {
  const document = {
    manifest: {
      format_version: 1, document_id: ID("doc"), project_id: ID("project"), title: "Sets", created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: ID("page"), name: "Page", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 0,
    },
    tokens: [], components,
  } as unknown as Document;
  document.component_sets = [{
    id: ID("buttons"), name: "Button", axes: [{ name: "State", values: ["Calm", "Loud"], switch_on: "Loud" }],
    members: [{ component_id: ID("calm"), values: ["Calm"] }, { component_id: ID("loud"), values: ["Loud"] }],
  }];
  const page = document.manifest.pages[0]!;
  page.nodes = [layer("frame", null, { children: [ID("use")] }), layer("use", "frame", { kind: "instance", component_ref: ID("calm"), overrides, ...extra })];
  page.ordered_root_ids = [ID("frame")];
  return document;
}
const use = (document: Document): Node => document.manifest.pages[0]!.nodes.find((node) => node.id.value === "use")!;
const valid = (document: Document) => {
  const read = parseDocumentJson(toJson(document));
  expect(read.ok ? null : read.error).toBeNull();
};

describe("withoutPrivateLayers: sets of variants", () => {
  it("leaves out a value that waits for a private layer of another variant, and keeps the others", () => {
    const document = file([button("calm", "nothing"), button("loud", "note")], { "loud-note.text.characters": "Secret", "loud-label.text.characters": "Kept" });
    valid(document);
    const before = structuredClone(document);
    const result = withoutPrivateLayers(document);
    expect(document).toEqual(before);
    expect(toJson(result.document)).not.toContain("Secret");
    expect(use(result.document).overrides).toEqual({ "loud-label.text.characters": "Kept" });
    valid(result.document);
  });

  it("leaves out a value that waits under the name of a property which writes only to a private layer", () => {
    const loud = button("loud", "note", { properties: [{ name: "Remark", type: "text", default: "Note", target: "loud-note.text.characters" }] });
    const document = file([button("calm", "nothing"), loud], { Remark: "Secret" });
    valid(document);
    const result = withoutPrivateLayers(document);
    expect(toJson(result.document)).not.toContain("Secret");
    valid(result.document);
  });

  it("leaves out the same value inside a component that holds the instance", () => {
    const loud = button("loud", "note", { properties: [{ name: "Remark", type: "text", default: "Note", target: "loud-note.text.characters" }] });
    const document = file([button("calm", "nothing"), loud], {});
    document.components.push({
      id: ID("card"), name: "Card", root_node_id: ID("card-root"), overrides_whitelist: [],
      nodes: [layer("card-root", null, { children: [ID("card-button")] }), layer("card-button", "card-root", { kind: "instance", component_ref: ID("calm"), overrides: { Remark: "Secret one" } })],
    });
    const node = use(document);
    node.component_ref = ID("card");
    node.overrides = { "card-button/Remark": "Secret two", "card-button/calm-label.text.characters": "Kept" };
    const result = withoutPrivateLayers(document);
    expect(toJson(result.document)).not.toContain("Secret");
    expect(use(result.document).overrides).toEqual({ "card-button/calm-label.text.characters": "Kept" });
    valid(result.document);
  });

  it("drops a state whose value goes with a private variant, and keeps the states that stay", () => {
    const document = file([button("calm", "nothing"), button("loud", "nothing"), button("hover", "root")], {});
    document.component_sets = [{
      id: ID("buttons"), name: "Button",
      axes: [{ name: "State", values: ["Calm", "Loud", "Hover"], states: { hover: "Hover" } }],
      members: [
        { component_id: ID("calm"), values: ["Calm"] },
        { component_id: ID("loud"), values: ["Loud"] },
        { component_id: ID("hover"), values: ["Hover"] },
      ],
    }];
    valid(document);
    const result = withoutPrivateLayers(document);
    const set = result.document.component_sets![0]!;
    expect(set.axes[0]!.values).toEqual(["Calm", "Loud"]);
    expect(set.axes[0]!.states).toBeUndefined();
    valid(result.document);
  });

  it("takes a private variant out of its set, with its value, what waited for it and the links that choose it", () => {
    const loud = button("loud", "root", { variant_axes: [{ name: "Tone", values: ["low", "high"], default_value: "low" }] });
    const document = file([button("calm", "nothing"), loud], { "loud-label.text.characters": "Secret" }, { variant: { Tone: "high" } });
    const page = document.manifest.pages[0]!;
    page.prototype = {
      links: [
        { id: ID("to-loud"), source_node_id: ID("use"), target_frame_id: ID("frame"), trigger: "click", action: "set_variant", variant_change: { instance_node_id: ID("use"), values: { State: "Loud" } } },
        { id: ID("to-calm"), source_node_id: ID("frame"), target_frame_id: ID("frame"), trigger: "click", action: "set_variant", variant_change: { instance_node_id: ID("use"), values: { State: "Calm" } } },
      ],
    } as unknown as typeof page.prototype;
    const before = structuredClone(document);
    const result = withoutPrivateLayers(document);
    expect(document).toEqual(before);
    expect(result.document.component_sets).toEqual([{ ...before.component_sets![0]!, axes: [{ name: "State", values: ["Calm"] }], members: [{ component_id: ID("calm"), values: ["Calm"] }] }]);
    expect(use(result.document).overrides).toEqual({});
    expect(use(result.document).variant).toBeUndefined();
    expect(result.document.manifest.pages[0]!.prototype!.links.map((link) => link.id.value)).toEqual(["to-calm"]);
    valid(result.document);
  });

  it("takes the set out when every variant is private", () => {
    const result = withoutPrivateLayers(file([button("calm", "root"), button("loud", "root")], {}));
    expect(result.document.component_sets).toBeUndefined();
    expect(result.document.manifest.pages[0]!.nodes.map((node) => node.id.value)).toEqual(["frame"]);
    valid(result.document);
  });

  it("changes no set when what is private is somewhere else", () => {
    const document = file([button("calm", "note"), button("loud", "nothing")], { "loud-note.text.characters": "Kept" });
    const result = withoutPrivateLayers(document);
    expect(result.document.component_sets).toEqual(document.component_sets);
    expect(use(result.document).overrides).toEqual({ "loud-note.text.characters": "Kept" });
    valid(result.document);
  });
});

describe("a variable that chooses the rule variant, on another member of a set", () => {
  const tone = { variant_axes: [{ name: "Tone", values: ["low", "high"], default_value: "low" }], variants: [] };
  const start = (): Document => {
    const document = file([button("calm", "nothing"), button("loud", "nothing", tone)], {}, { component_ref: ID("loud"), variant_tokens: { Tone: "tone" } });
    document.tokens = [{ id: ID("tone"), name: "tone", kind: { kind: "text" }, value: "high", alias: null }] as unknown as Document["tokens"];
    return document;
  };
  /** Runs each step on the document and gives how it stands after each. */
  const run = (...steps: Operation[]): Document[] => {
    const store = new DocumentStore({ document: start() });
    return steps.map((operation) => {
      expect(store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] })).toMatchObject({ ok: true });
      return structuredClone(store.getDocument());
    });
  };
  const choose = (variant: Record<string, string>): Operation => ({ kind: "SetInstanceVariant", instance_id: ID("use"), variant });

  it("rests on a variant without that axis and is there again on the way back", () => {
    valid(start());
    const [away, back] = run(choose({ State: "Calm" }), choose({ State: "Loud" }));
    expect(use(away!).component_ref).toEqual(ID("calm"));
    expect(use(away!).variant_tokens).toEqual({ Tone: "tone" });
    valid(away!);
    expect(use(back!).component_ref).toEqual(ID("loud"));
    expect(use(back!).variant_tokens).toEqual({ Tone: "tone" });
  });

  it("goes when that value is chosen by hand", () => {
    expect(use(run(choose({ Tone: "low" }))[0]!).variant_tokens).toBeUndefined();
  });

  it("goes with the last variant that has the axis", () => {
    const [, apart] = run(choose({ State: "Calm" }), { kind: "DeleteComponentSet", id: ID("buttons"), confirm: true });
    expect(use(apart!).variant_tokens).toBeUndefined();
    valid(apart!);
  });
});

describe("withoutPrivateLayers: a state value becomes the rest value", () => {
  it("drops the look of the new rest value when the default member is private", () => {
    const document = file([button("calm", "root"), button("loud", "nothing")], {});
    document.component_sets![0]!.axes = [{ name: "State", values: ["Calm", "Loud"], states: { hover: "Loud" } }];
    valid(document);
    const result = withoutPrivateLayers(document);
    const set = result.document.component_sets![0]!;
    expect(set.members.map((member) => member.component_id.value)).toEqual(["loud"]);
    expect(set.axes[0]!.states).toBeUndefined();
    // The result is a document the core accepts.
    expect(componentSetsIssue(result.document.component_sets, result.document.components)).toBeNull();
    valid(result.document);
  });

  it("keeps a look that is not the new rest value", () => {
    const document = file([button("calm", "root"), button("loud", "nothing"), button("focused", "nothing")], {});
    document.component_sets![0]!.axes = [{ name: "State", values: ["Calm", "Loud", "Focus"], states: { hover: "Loud", focus: "Focus" } }];
    document.component_sets![0]!.members.push({ component_id: ID("focused"), values: ["Focus"] });
    valid(document);
    const result = withoutPrivateLayers(document);
    expect(result.document.component_sets![0]!.axes[0]!.states).toEqual({ focus: "Focus" });
  });
});
