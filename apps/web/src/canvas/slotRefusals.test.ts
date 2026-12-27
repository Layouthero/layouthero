// V5-F10 (0.3.5): a change that content of a slot stands in the way of names the slot and the layers, in both languages.
import { afterAll, describe, expect, it } from "vitest";
import { DocumentStore, createOwnerActor, parseId, type Component, type Document, type Operation } from "@layouthero/core";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { setLocale } from "../i18n/index.ts";
import { buttonComponent, cardComponent, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

afterAll(() => setLocale("pl"));

/** The card under another name and ids, with the slots given. */
function card(id: string, name: string, slots: Component["slots"]): Component {
  const text = JSON.stringify(cardComponent()).replaceAll("comp-card", id).replaceAll('"card-', `"${id}-`);
  return { ...(JSON.parse(text) as Component), name, slots: slots?.map((slot) => ({ ...slot, node_id: parseId(`${id}-body`) })) };
}

const slot = (id: string, name: string, more: object = {}) => ({ id, name, node_id: parseId("x"), allowed_kinds: ["text", "rect"] as const, ...more }) as NonNullable<Component["slots"]>[number];

/** Card/A holds "Price", "Photo" and one hidden layer in "Body"; Card/B has another slot, Card/C none. `set` makes them variants. */
function start(set: boolean, more: Component[] = []): DocumentStore {
  const components = [card("a", "Card/A", [slot("body", "Body", { max: 3 })]), card("b", "Card/B", [slot("foot", "Footer")]), card("c", "Card/C", undefined), buttonComponent(), ...more];
  const base = makeDsDoc({ components });
  const page = base.manifest.pages[0]!;
  const held = [
    makeNode("price", "text", "one", { name: "Price", text: { characters: "9", font_size: 14, font_id: "inter-regular-4.0" } }),
    makeNode("photo", "rect", "one", { name: "Photo" }),
    { ...makeNode("draft", "rect", "one", { name: "Draft" }), visible: false },
  ].map((node) => ({ ...node }));
  const one = makeNode("one", "instance", null, { component_ref: parseId("a"), children: held.map((node) => node.id) });
  const free = [makeNode("extra", "rect", null, { name: "Extra" }), makeNode("box", "frame", null, { name: "Box" })];
  const document = {
    ...base,
    manifest: { ...base.manifest, pages: [{ ...page, nodes: [one, ...held, ...free], ordered_root_ids: [one.id, ...free.map((node) => node.id)] }] },
    required_features: ["components.slots.2"],
  } as Document;
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner") });
  if (set) {
    const members = ["a", "b", "c"].map((id) => ({ component_id: parseId(id), values: [id.toUpperCase()] }));
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "CreateComponentSet", set: { id: parseId("cards"), name: "Card", axes: [{ name: "Kind", values: ["A", "B", "C"] }], members } }] });
    if (!made.ok) throw made.error;
  }
  return store;
}

/** What the screen says of a refused change; the document stays as it was. */
function refusal(store: DocumentStore, operation: Operation): { en: string; pl: string } {
  const before = JSON.stringify(store.getDocument());
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
  if (applied.ok) throw new Error("the change went through");
  expect(applied.error.code).toBe("SLOT_VIOLATION");
  expect(JSON.stringify(store.getDocument())).toBe(before);
  const said = (locale: "en" | "pl") => (setLocale(locale), commandErrorText(applied.error));
  return { en: said("en"), pl: said("pl") };
}

const variant = (value: string): Operation => ({ kind: "SetInstanceVariant", instance_id: parseId("one"), variant: { Kind: value } });
const swap = (id: string): Operation => ({ kind: "SwapInstance", instance_id: parseId("one"), target_component_id: parseId(id), confirm: true });
const move = (id: string): Operation => ({ kind: "MoveNode", id: parseId(id), parent_id: parseId("one"), index: 0 });

const NONE = {
  en: "“Card/C” has no slot, and these layers are in one: “Price”, “Photo”, hidden layers: 1. Move or remove them first.",
  pl: "„Card/C” nie ma slotu, a te warstwy są w slocie: „Price”, „Photo”, ukryte warstwy: 1. Najpierw je przenieś lub usuń.",
};
const OTHER = {
  en: "“Card/B” has no slot “Body”, which holds: “Price”, “Photo”, hidden layers: 1. Move or remove them first.",
  pl: "„Card/B” nie ma slotu „Body”, w którym są: „Price”, „Photo”, ukryte warstwy: 1. Najpierw je przenieś lub usuń.",
};

describe("content of a slot that a change has no place for", () => {
  it("is named when another variant is chosen", () => {
    expect(refusal(start(true), variant("C"))).toEqual(NONE);
    expect(refusal(start(true), variant("B"))).toEqual(OTHER);
  });

  it("is named when the instance is swapped, for a variant of its set and for another component", () => {
    for (const set of [true, false]) {
      expect(refusal(start(set), swap("c")), String(set)).toEqual(NONE);
      expect(refusal(start(set), swap("b")), String(set)).toEqual(OTHER);
    }
  });

  it("is named when instances are moved to another component", () => {
    const migrate: Operation = { kind: "MigrateInstances", instance_ids: [parseId("one")], target_component_id: parseId("c"), field_map: [], confirm: true };
    expect(refusal(start(false), migrate)).toEqual(NONE);
  });

  it("names five layers and counts the others", () => {
    const store = start(false);
    const document = structuredClone(store.getDocument()) as Document;
    const page = document.manifest.pages[0]!;
    for (let at = 1; at <= 5; at += 1) {
      page.nodes.push({ ...makeNode(`more-${at}`, "rect", "one", { name: `More ${at}` }), slot: "body" });
      page.nodes[0]!.children.push(parseId(`more-${at}`));
    }
    const full = new DocumentStore({ document, defaultActor: createOwnerActor("owner") });
    expect(refusal(full, swap("c")).en).toContain("“Price”, “Photo”, “More 1”, “More 2”, “More 3” and 2 more, hidden layers: 1.");
    expect(refusal(full, swap("c")).pl).toContain("„More 3” i jeszcze 2, ");
  });
});

describe("a layer that a slot does not take", () => {
  it("hears that the slot is full, and of what", () => {
    expect(refusal(start(false), move("extra"))).toEqual({
      en: "The slot “Body” is full. It takes at most 3 and holds: “Price”, “Photo”, hidden layers: 1.",
      pl: "Slot „Body” jest pełny. Mieści najwyżej 3, a ma: „Price”, „Photo”, ukryte warstwy: 1.",
    });
  });

  it("hears that the slot does not take it", () => {
    expect(refusal(start(false), move("box"))).toEqual({ en: "The slot “Body” does not take “Box”.", pl: "Slot „Body” nie przyjmuje „Box”." });
  });
});
