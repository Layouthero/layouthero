// V5-F10: both cores answer the description cases the same way; see `component_description_cases.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { componentsInUse, computeRequiredFeatures, DocumentStore, findComponents, parseClipboardPayload, parseDocumentJson, parseId, planClipboardPaste, serializeClipboard, serializeClipboardPayload, toJson, type Component, type Document, type Operation } from "./index";

interface Words {
  description: string | null;
  keywords: string[] | null;
}
interface Case {
  name: string;
  operations: Array<Record<string, unknown>>;
  then?: Array<Record<string, unknown>>;
  refused?: string;
  expected: Record<string, Words>;
  released?: Record<string, Words>;
  required: boolean;
}
const file = JSON.parse(readFileSync(new URL("./__fixtures__/component-description-cases.json", import.meta.url), "utf8")) as {
  document: { components: unknown[] };
  cases: Case[];
  files: Array<{ name: string; held: Record<string, unknown>; expected: Words }>;
};

const read = (raw: unknown): Document => {
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
};
/** A new component is written as in a file, so it is read as one. */
const operation = (listed: Record<string, unknown>): Operation => {
  if (listed.kind === "CreateComponent") return { kind: "CreateComponent", component: read({ ...file.document, components: [...file.document.components, listed.component] }).components.at(-1)! };
  return (typeof listed.id === "string" ? { ...listed, id: parseId(listed.id) } : listed) as unknown as Operation;
};
const words = (component: Component | undefined): Words => ({ description: component?.description ?? null, keywords: component?.keywords ?? null });
const FEATURE = "components.description.1";

describe("the words of a component", () => {
  it.each(file.cases)("$name", (step) => {
    const store = new DocumentStore({ document: read(file.document) });
    const apply = (listed: Case["operations"] | undefined) => {
      if (!listed?.length) return "";
      const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: listed.map(operation) });
      return applied.ok ? "" : applied.error.message;
    };
    expect(apply(step.operations)).toBe("");
    const refusal = apply(step.then);
    if (step.refused) expect(refusal).toContain(step.refused);
    else expect(refusal).toBe("");

    const document = store.getDocument();
    for (const [id, expected] of Object.entries(step.expected)) expect(words(document.components.find((component) => component.id.value === id))).toEqual(expected);
    for (const [id, expected] of Object.entries(step.released ?? {})) expect(words(document.library!.releases[0]!.components.find((component) => component.id.value === id))).toEqual(expected);
    expect(computeRequiredFeatures(document).includes(FEATURE)).toBe(step.required);
    // What was written is read back the same.
    const again = parseDocumentJson(toJson(document));
    expect(again.ok && again.value.components.map(words)).toEqual(document.components.map(words));
  });

  it("shows the words of the pinned version", () => {
    const store = new DocumentStore({ document: read(file.document) });
    const run = (...listed: Array<Record<string, unknown>>) => expect(store.applyBatch({ expected_revision: store.getRevision(), operations: listed.map(operation) }).ok).toBe(true);
    run({ kind: "UpdateComponent", id: "chip", patch: { description: "Old words" } }, { kind: "PublishLibraryRelease", version: "v1" });
    run({ kind: "UpdateComponent", id: "chip", patch: { description: "New words" } }, { kind: "PinLibraryRelease", version: "v1" });
    expect(componentsInUse(store.getDocument()).map((component) => component.description)).toEqual(["Old words"]);
  });

  it("goes into another project with a pasted instance", () => {
    const source = new DocumentStore({ document: read(file.document) });
    const page = source.getDocument().manifest.pages[0]!.id.value;
    const made = source.applyBatch({
      expected_revision: source.getRevision(),
      operations: [
        operation({ kind: "UpdateComponent", id: "chip", patch: { description: "A small label", keywords: ["tag"] } }),
        { kind: "CreateInstance", id: parseId("use"), component_id: parseId("chip"), page_id: parseId(page), geometry: { x: 0, y: 0, width: 80, height: 24, rotation: 0 } },
      ],
    });
    expect(made.ok).toBe(true);
    const payload = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(source.getDocument(), page, ["use"])));
    if (!payload.ok) throw new Error(payload.message);
    const target = new DocumentStore({ document: read({ ...file.document, components: [] }) });
    let next = 0;
    const planned = planClipboardPaste({ document: target.getDocument(), pageId: page, payload: payload.payload, idFactory: () => parseId(`pasted-${++next}`) });
    if (!planned.ok) throw new Error(planned.message);
    expect(target.applyBatch({ expected_revision: target.getRevision(), operations: planned.operations }).ok).toBe(true);
    expect(target.getDocument().components.map(words)).toEqual([{ description: "A small label", keywords: ["tag"] }]);
  });

  it.each(file.files)("of a file made elsewhere: $name", (step) => {
    const raw = structuredClone(file.document);
    Object.assign(raw.components[0] as object, step.held);
    const document = read(raw);
    expect(words(document.components[0])).toEqual(step.expected);
    expect(computeRequiredFeatures(document).includes(FEATURE)).toBe(step.expected.description !== null || step.expected.keywords !== null);
  });
});

describe("finding a component", () => {
  const component = (name: string, more: Partial<Component> = {}): Component => ({ id: parseId(`id-${name}`), name, root_node_id: parseId("r"), nodes: [], overrides_whitelist: [], ...more });
  const list = [
    component("Alert", { description: "Shows an error on a button" }),
    component("Icon", { keywords: ["Button", "Przycisk"] }),
    component("Card", { group: "Buttons and cards" }),
    component("Old button", { deprecation: { message: "gone", date: "2026-01-01", replacement_id: null } }),
    component("Button"),
    component("Łącznik", { keywords: ["Zażółć"] }),
  ];
  const found = (query: string) => findComponents(list, query).map((item) => `${item.component.name}:${item.match}`);

  it("matches the name, then the group, then own words, then the description, and a deprecated one comes last", () => {
    expect(found("button")).toEqual(["Button:name", "Card:group", "Icon:keyword", "Alert:description", "Old button:name"]);
  });
  it("ignores case and marks, also the letters that NFD does not take apart", () => {
    expect(found("lacznik")).toEqual(["Łącznik:name"]);
    expect(found("ZAZOLC")).toEqual(["Łącznik:keyword"]);
    expect(found("PRZYCISK")).toEqual(["Icon:keyword"]);
  });
  it("asks every word of the query, each in any field, and keeps the order of the list for equal ones", () => {
    expect(found("button error")).toEqual(["Alert:description"]);
    expect(found("button nothing")).toEqual([]);
    expect(found("  ")).toEqual(["Alert:name", "Icon:name", "Card:name", "Button:name", "Łącznik:name", "Old button:name"]);
  });
  it("finds by id, after the words", () => {
    expect(found("id-card")).toEqual(["Card:id"]);
  });
});
