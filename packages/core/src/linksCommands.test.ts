import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/v41-structure/structure.json";
import { DocumentStore, parseDocumentJson, type Document, type Operation } from "./index";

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

const nodeOf = (doc: Document, id: string) =>
  [...doc.manifest.pages.flatMap((page) => page.nodes), ...doc.components.flatMap((c) => c.nodes)].find((n) => n.id.value === id)!;

describe("setting a layer link by command", () => {
  it("sets and removes a link", () => {
    const s = store();
    expect(run(s, [{ kind: "UpdateNode", id: { value: "heading" }, patch: { link: { to: "page:page-1" } } }]).ok).toBe(true);
    expect(nodeOf(s.current, "heading").link).toEqual({ to: "page:page-1" });
    expect(run(s, [{ kind: "UpdateNode", id: { value: "heading" }, patch: { link: null } }]).ok).toBe(true);
    expect(nodeOf(s.current, "heading").link).toBeUndefined();
  });

  it("refuses a missing page and a missing layer, naming both ids", () => {
    const s = store();
    const page = run(s, [{ kind: "UpdateNode", id: { value: "heading" }, patch: { link: { to: "page:nope" } } }]);
    expect(page.ok).toBe(false);
    expect(page.ok ? "" : page.error.message).toContain("nope");
    expect(page.ok ? "" : page.error.message).toContain("heading");
    const node = run(s, [{ kind: "UpdateNode", id: { value: "heading" }, patch: { link: { to: "node:nope" } } }]);
    expect(node.ok).toBe(false);
    expect(node.ok ? "" : node.error.message).toContain("nope");
  });

  it("refuses a link around a linked layer", () => {
    const s = store();
    expect(run(s, [{ kind: "UpdateNode", id: { value: "heading" }, patch: { link: { to: "https://example.com" } } }]).ok).toBe(true);
    const around = run(s, [{ kind: "UpdateNode", id: { value: "content" }, patch: { link: { to: "https://example.com" } } }]);
    expect(around.ok).toBe(false);
    expect(around.ok ? "" : around.error.message).toContain("heading");
  });

  it("refuses a link on a ul", () => {
    const s = store();
    expect(run(s, [{ kind: "UpdateNode", id: { value: "list" }, patch: { link: { to: "https://example.com" } } }]).ok).toBe(false);
  });

  it("refuses a run link inside a linked layer", () => {
    const s = store();
    expect(run(s, [{ kind: "UpdateNode", id: { value: "heading" }, patch: { link: { to: "https://example.com" } } }]).ok).toBe(true);
    const result = run(s, [{ kind: "FormatText", id: { value: "heading" }, start: 0, end: 4, format: { link: "https://example.com" } }]);
    expect(result.ok).toBe(false);
  });
});
