// V5-F10: what a definition of properties may be, and that a file keeps it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planClipboardPaste, serializeClipboard } from "./clipboard";
import { DocumentStore, operationsWithEmojiSwitch, parseDocumentJson, parseId, resolveInstance, toJson, type ComponentProperty, type Document, type Operation } from "./index";
import { MAX_CHOICES, MAX_PROPERTIES, MAX_PROPERTY_NAME } from "./componentProperties";

const file = JSON.parse(readFileSync(new URL("./__fixtures__/component-cases.json", import.meta.url), "utf8")) as { document: unknown };

function load(): Document {
  const parsed = parseDocumentJson(JSON.stringify(file.document));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}
const cta = (document: Document) => document.components.find((c) => c.id.value === "cta")!;

/** The text of the refusal of these properties for the component `cta`, or an empty text. */
function refusal(change: (properties: ComponentProperty[]) => ComponentProperty[]): string {
  const store = new DocumentStore({ document: load() });
  const properties = change(structuredClone(cta(store.getDocument()).properties!));
  const applied = store.applyBatch({
    expected_revision: store.getRevision(),
    operations: [{ kind: "UpdateComponent", id: parseId("cta"), patch: { properties } }],
  });
  return applied.ok ? "" : applied.error.message;
}
const edit = (key: string, patch: Partial<ComponentProperty>) =>
  refusal((all) => all.map((property) => (property.id === key ? { ...property, ...patch } : property)));
const add = (property: ComponentProperty) => refusal((all) => [...all, property]);
const yes: ComponentProperty = { id: "more", name: "More", type: "boolean", default: true, targets: [] };

describe("definitions of properties", () => {
  it("takes a free name and a property that drives nothing yet", () => {
    expect(add({ ...yes, name: "Czy pokazać ikonę? (lewa)" })).toBe("");
  });

  it.each([
    ["a name used twice", () => edit("badge", { name: "Mood" }), "duplicate"],
    ["a key used twice", () => add({ ...yes, id: "badge" }), "duplicate"],
    ["a key that is also an override key", () => add({ ...yes, id: "paint" }), ""],
    ["a name that is too long", () => edit("badge", { name: "x".repeat(MAX_PROPERTY_NAME + 1) }), "name"],
    ["a name with a line break", () => edit("badge", { name: "a\nb" }), "name"],
    ["a field that does not fit the kind", () => edit("badge", { targets: ["cta-label.text.characters"] }), "cta-label.text.characters"],
    ["a text on a layer that is no text", () => edit("caption", { targets: ["cta-badge.text.characters"] }), "cta-badge"],
    ["the visibility of the root", () => edit("badge", { targets: ["cta-root.visible"] }), "root"],
    ["a layer value driven twice", () => add({ ...yes, targets: ["cta-badge.visible"] }), "cta-badge.visible"],
    ["too many choices", () => edit("mood", { options: ["calm", ...Array.from({ length: MAX_CHOICES }, (_, i) => `c${i}`)] }), "options"],
    ["a default that is no choice", () => edit("mood", { default: "loud" }), "not one of"],
    ["preferred values on a text", () => edit("caption", { preferred: ["star"] }), "cannot prefer"],
    ["a preferred component that is not there", () => edit("mark", { preferred: ["nothing"] }), "not there"],
    ["too many properties", () => refusal((all) => [...all, ...Array.from({ length: MAX_PROPERTIES }, (_, i) => ({ ...yes, id: `p${i}`, name: `P ${i}` }))]), "properties"],
  ])("refuses %s", (_name, run, text) => {
    if (text === "") expect(run()).toBe("");
    else expect(run()).toContain(text);
  });

  it("keeps every field through a save", () => {
    const document = load();
    cta(document).nested_properties = ["cta-mark"];
    cta(document).variant_axes = [{ name: "on", values: ["off", "on"], default_value: "off", switch_on: "on" }];
    const saved = toJson(document);
    const again = parseDocumentJson(saved);
    if (!again.ok) throw again.error;
    expect(cta(again.value)).toEqual(cta(document));
    expect(toJson(again.value)).toBe(saved);
  });
});

/** A patch from an agent can hold anything. It is refused with a text, and the document stays as it was. */
describe("a definition that is not one", () => {
  const good = { id: "more", name: "More", type: "boolean", default: true };
  const patches: Array<[string, Record<string, unknown>]> = [
    ["a text for the list", { properties: "x" }],
    ["a number for the list", { properties: 5 }],
    ["an object for the list", { properties: {} }],
    ["null in the list", { properties: [null] }],
    ["a text in the list", { properties: ["x"] }],
    ["a list in the list", { properties: [[]] }],
    ["a kind from the prototype", { properties: [{ ...good, type: "constructor" }] }],
    ["a kind from the prototype with a layer", { properties: [{ ...good, type: "constructor", targets: ["cta-badge.visible"] }] }],
    ["another kind from the prototype", { properties: [{ ...good, type: "__proto__" }] }],
    ["a kind in a list", { properties: [{ ...good, type: ["boolean"] }] }],
    ["a name that cannot be written", { properties: [{ ...good, name: { toString: 1, valueOf: 1 } }] }],
    ["an id that cannot be written", { properties: [{ ...good, id: { toString: 1, valueOf: 1 } }] }],
    ["a number for the one target", { properties: [{ name: "old", type: "boolean", default: true, target: 5 }] }],
    ["a number for a target", { properties: [{ ...good, targets: [5] }] }],
    ["a text for the targets", { properties: [{ ...good, targets: "cta-badge.visible" }] }],
    ["a text for the choices", { properties: [{ ...good, type: "select", default: "a", options: "a" }] }],
    ["a text for the preferred", { properties: [{ ...good, type: "instance", default: "dot", preferred: "star" }] }],
    ["a text for the shown layers", { nested_properties: "cta-mark" }],
    ["null in the shown layers", { nested_properties: [null] }],
    ["null in the axes", { properties: [], variant_axes: [null] }],
    ["a number for the axes", { properties: [], variant_axes: 5 }],
    ["a number for the override keys", { properties: [good], overrides_whitelist: 5 }],
  ];

  it.each(patches)("in a change: %s", (_name, patch) => {
    const store = new DocumentStore({ document: load() });
    const before = toJson(store.getDocument());
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateComponent", id: parseId("cta"), patch } as unknown as Operation],
    });
    expect(applied.ok ? "accepted" : applied.error.code).toBe("VALIDATION");
    expect(toJson(store.getDocument())).toBe(before);
  });

  it.each<[string, unknown]>([
    ["a text for the renames", "x"],
    ["null in the renames", [null]],
    ["a text in the renames", ["x"]],
    ["a number for the property", [{ property: 5, from: "a", to: "b" }]],
    ["no new word", [{ property: "mood", from: "a" }]],
    ["a property that is no choice", [{ property: "caption", from: "a", to: "b" }]],
  ])("in a rename of choices: %s", (_name, renamed_choices) => {
    const store = new DocumentStore({ document: load() });
    const before = toJson(store.getDocument());
    const properties = structuredClone(cta(store.getDocument()).properties);
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateComponent", id: parseId("cta"), patch: { properties, renamed_choices } } as unknown as Operation],
    });
    expect(applied.ok ? "accepted" : applied.error.code).toBe("VALIDATION");
    expect(toJson(store.getDocument())).toBe(before);
  });

  it.each(patches)("in a new component: %s", (_name, patch) => {
    const store = new DocumentStore({ document: load() });
    const before = toJson(store.getDocument());
    const root = { ...structuredClone(cta(store.getDocument()).nodes[0]!), id: parseId("new-root"), children: [] };
    const component = { id: parseId("new"), name: "New", root_node_id: root.id, nodes: [root], overrides_whitelist: [], ...patch };
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "CreateComponent", component } as unknown as Operation],
    });
    expect(applied.ok ? "accepted" : applied.error.code).toBe("VALIDATION");
    expect(toJson(store.getDocument())).toBe(before);
  });
});

describe("a text property with an emoji", () => {
  it("resolves whole, and brings the emoji switch with it", () => {
    const document = load();
    const set: Operation = { kind: "SetOverride", instance_id: parseId("cta-one"), key: "caption", value: "Buy 😀🎉" };
    expect(operationsWithEmojiSwitch(document, [set])).toEqual([set, { kind: "SetFallbackFonts", emoji: true }]);
    const store = new DocumentStore({ document });
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [set] });
    expect(made.ok ? "" : made.error.message).toBe("");
    const resolved = resolveInstance(store.getDocument(), store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "cta-one")!);
    expect(resolved.resolved_nodes.map(({ node }) => node.text?.characters)).toContain("Buy 😀🎉");
  });
});

describe("copy and paste of an instance with properties", () => {
  /** What the pasted instance draws, by the names of the layers of its component. */
  function drawnByName(document: Document, pageNode: number): Record<string, unknown> {
    const instance = document.manifest.pages[0]!.nodes[pageNode]!;
    return Object.fromEntries(
      resolveInstance(document, instance).resolved_nodes.map(({ node }) => [
        node.name,
        [node.visible, node.text?.characters ?? null, node.component_ref ? document.components.find((c) => c.id.value === node.component_ref!.value)?.name : null],
      ])
    );
  }

  it("keeps the values in another document, where the layers get new ids", () => {
    const source = new DocumentStore({ document: load() });
    const set = (key: string, value: unknown): Operation => ({ kind: "SetOverride", instance_id: parseId("cta-one"), key, value });
    const made = source.applyBatch({
      expected_revision: source.getRevision(),
      operations: [set("caption", "Buy"), set("badge", { token_id: "cta-off" }), set("mark", "star"), set("cta-mark/star-glow-shown", false), set("cta-free.text.characters", "Mine")],
    });
    expect(made.ok ? "" : made.error.message).toBe("");
    const payload = serializeClipboard(source.getDocument(), "page-1", ["cta-one"]);
    // The components a value names come along.
    expect(payload.components.map((component) => component.name).sort()).toEqual(["Call to action", "Dot", "Star"]);
    expect(payload.tokens.map((token) => token.id.value)).toEqual(["cta-off"]);

    const empty = load();
    empty.components = [];
    empty.tokens = [];
    empty.manifest.pages[0]!.nodes = [];
    empty.manifest.pages[0]!.ordered_root_ids = [];
    empty.manifest.document_id = parseId("doc-other");
    const target = new DocumentStore({ document: empty });
    let next = 0;
    const planned = planClipboardPaste({ document: target.getDocument(), pageId: "page-1", payload, idFactory: () => parseId(`new-${(next += 1)}`), targetAssetHashes: [] });
    if (!planned.ok) throw new Error(planned.message);
    const applied = target.applyBatch({ expected_revision: target.getRevision(), operations: planned.operations });
    expect(applied.ok ? "" : applied.error.message).toBe("");

    const pasted = target.getDocument();
    expect(drawnByName(pasted, 0)).toEqual(drawnByName(source.getDocument(), 3));
    const cta = pasted.components.find((component) => component.name === "Call to action")!;
    const layers = new Set(cta.nodes.map((node) => node.id.value));
    for (const property of cta.properties!) {
      for (const path of property.targets!) expect(layers.has(path.slice(0, path.indexOf("."))), path).toBe(true);
    }
    const overrides = pasted.manifest.pages[0]!.nodes[0]!.overrides;
    for (const key of Object.keys(overrides)) {
      if (key.includes("/")) expect(layers.has(key.split("/")[0]!), key).toBe(true);
      else if (key.includes(".")) expect(layers.has(key.slice(0, key.indexOf("."))), key).toBe(true);
    }
  });
});
