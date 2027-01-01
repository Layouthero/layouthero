import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/v41-structure/structure.json";
import { DocumentStore, parseDocumentJson, parseId, type Document, type Node, type Operation } from "./index";

function store(): DocumentStore {
  const parsed = parseDocumentJson(JSON.stringify(cases));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return new DocumentStore({ document: parsed.value });
}

function run(store: DocumentStore, operations: Operation[]) {
  return store.applyBatch(
    { expected_revision: store.current.manifest.revision, operations },
    { id: "me", kind: "owner", scopes: ["write", "undo_redo"] },
  );
}

const textBody = (runs: import("./index").StyledRange[]) => ({ characters: "Hello world", font_id: "inter-regular-4.0", font_size: 16, runs });

describe("link refusals on every entry path", () => {
  it("refuses a whole text with a missing target, and accepts one that is there", () => {
    const s = store();
    const bad = run(s, [{ kind: "UpdateNode", id: parseId("heading"), patch: { text: textBody([{ start: 0, end: 2, link: "page:gone" }]) } }]);
    expect(bad.ok).toBe(false);
    const good = run(s, [{ kind: "UpdateNode", id: parseId("heading"), patch: { text: textBody([{ start: 0, end: 2, link: "page:page-1" }]) } }]);
    expect(good.ok).toBe(true);
  });

  it("refuses a created text that links itself and holds a run link", () => {
    const s = store();
    const made: Node = {
      id: parseId("new-text"), kind: "text", name: "new", parent_id: null, children: [], visible: true, locked: false,
      geometry: { x: 0, y: 0, width: 100, height: 20, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
      min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
      overrides: {}, semantic_role: null, link: { to: "https://example.com" },
      text: { characters: "Hi", font_id: "inter-regular-4.0", font_size: 16, runs: [{ start: 0, end: 1, link: "https://example.com" }] },
    };
    expect(run(s, [{ kind: "CreateNode", node: made, page_id: parseId("page-1") }]).ok).toBe(false);
  });

  it("refuses FormatText and SetTextRuns with a target that is not there", () => {
    const s = store();
    expect(run(s, [{ kind: "FormatText", id: parseId("heading"), start: 0, end: 2, format: { link: "page:gone" } }]).ok).toBe(false);
    expect(run(s, [{ kind: "SetTextRuns", id: parseId("heading"), runs: [{ start: 0, end: 2, link: "node:gone" }] }]).ok).toBe(false);
  });

  it("refuses SetOverride with a missing link target or a text with a missing run target", () => {
    const s = store();
    // An instance on the page: use the first instance found, else skip the override check by creating one.
    const instance = [...s.current.manifest.pages.flatMap((page) => page.nodes)].find((node) => node.kind === "instance");
    expect(instance).toBeDefined();
    const badLink = run(s, [{ kind: "SetOverride", instance_id: instance!.id, key: "card.link", value: { to: "page:gone" } }]);
    expect(badLink.ok).toBe(false);
    const badText = run(s, [{
      kind: "SetOverride", instance_id: instance!.id, key: "card-title.text",
      value: { characters: "Hi", font_id: "inter-regular-4.0", font_size: 16, runs: [{ start: 0, end: 1, link: "node:gone" }] },
    }]);
    expect(badText.ok).toBe(false);
  });

  it("refuses a component node patch with a missing run target", () => {
    const s = store();
    const result = run(s, [{
      kind: "UpdateComponent", id: parseId("card-component"),
      patch: { node_patches: [{ id: parseId("card-title"), patch: { text: textBody([{ start: 0, end: 2, link: "page:gone" }]) } }] },
    }]);
    expect(result.ok).toBe(false);
  });

  it("refuses a link on an instance whose component holds a link inside, but allows a root-only link", () => {
    const makeDoc = (rootExtra: Partial<Node>, childExtra: Partial<Node>): Document => {
      const base = (id: string, parent: string | null, extra: Partial<Node>): Node => ({
        id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 100, height: 20, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
        min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, asset_ref: null, component_ref: null,
        overrides: {}, semantic_role: null, ...extra,
      });
      const root = base("root", null, { children: [parseId("child")], ...rootExtra });
      const child = base("child", "root", childExtra);
      return {
        manifest: {
          format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "t",
          created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z",
          pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [base("inst", null, { kind: "instance", component_ref: parseId("comp") })], ordered_root_ids: [parseId("inst")] }],
          active_branch: null, revision: 1,
        },
        tokens: [],
        components: [{ id: parseId("comp"), name: "Comp", root_node_id: parseId("root"), nodes: [root, child], overrides_whitelist: [] }],
      };
    };
    const rootOnly = new DocumentStore({ document: makeDoc({ element: { tag: "a" } as Node["element"] }, {}) });
    expect(run(rootOnly, [{ kind: "UpdateNode", id: parseId("inst"), patch: { link: { to: "https://example.com" } } }]).ok).toBe(true);
    const childLinked = new DocumentStore({ document: makeDoc({}, { link: { to: "https://example.com" } }) });
    expect(run(childLinked, [{ kind: "UpdateNode", id: parseId("inst"), patch: { link: { to: "https://example.com" } } }]).ok).toBe(false);
  });

  it("keeps the link a layer has when its target is gone, but refuses another missing one", () => {
    const s = store();
    expect(run(s, [{ kind: "UpdateNode", id: parseId("heading"), patch: { link: { to: "node:sign-up" } } }]).ok).toBe(true);
    expect(run(s, [{ kind: "DeleteNode", id: parseId("sign-up") }]).ok).toBe(true);
    expect(run(s, [{ kind: "UpdateNode", id: parseId("heading"), patch: { link: { to: "node:sign-up" } } }]).ok).toBe(true);
    expect(run(s, [{ kind: "UpdateNode", id: parseId("heading"), patch: { link: { to: "node:nowhere" } } }]).ok).toBe(false);
    expect(run(s, [{ kind: "UpdateNode", id: parseId("heading"), patch: { name: "renamed" } }]).ok).toBe(true);
  });
});
