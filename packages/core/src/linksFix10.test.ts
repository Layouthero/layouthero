import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/v41-structure/structure.json";
import { DocumentStore, nestedLinks, parseDocumentJson, parseId, type Document, type Operation } from "./index";
import { planClipboardPaste, serializeClipboard } from "./clipboard";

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

describe("nesting that comes from moving", () => {
  it("allows moving a linked layer into a linked frame and lists the pair", () => {
    const s = store();
    expect(run(s, [{ kind: "UpdateNode", id: parseId("top"), patch: { link: { to: "https://example.com" } } }]).ok).toBe(true);
    expect(run(s, [{ kind: "UpdateNode", id: parseId("heading"), patch: { link: { to: "https://example.com" } } }]).ok).toBe(true);
    // heading is not under top yet; move it there.
    expect(run(s, [{ kind: "MoveNode", id: parseId("heading"), parent_id: parseId("top") }]).ok).toBe(true);
    expect(nestedLinks(s.current)).toContainEqual({ outer: "top", inner: "heading" });
  });

  it("allows changing a tag to a or button inside a linked frame", () => {
    const s = store();
    expect(run(s, [{ kind: "UpdateNode", id: parseId("top"), patch: { link: { to: "https://example.com" } } }]).ok).toBe(true);
    expect(run(s, [{ kind: "UpdateNode", id: parseId("find"), patch: { element: { tag: "a" } } }]).ok).toBe(true);
    expect(nestedLinks(s.current)).toContainEqual({ outer: "top", inner: "find" });
  });

  it("paste into a linked frame keeps its links and lists the pair", () => {
    const parsed = parseDocumentJson(JSON.stringify(cases));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const document: Document = parsed.value;
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "heading")!.text!.runs = [
      { start: 0, end: 2, link: "page:page-1" },
    ];
    const planned = planClipboardPaste({
      document, pageId: "page-1", payload: serializeClipboard(document, "page-1", ["heading"]),
      parentId: "top", idFactory: (() => { let n = 0; return () => ({ value: `pasted-${n++}` }); })(),
    });
    if (!planned.ok) throw new Error(planned.message);
    const linked = new DocumentStore({ document: JSON.parse(JSON.stringify(document)) as Document });
    expect(run(linked, [{ kind: "UpdateNode", id: parseId("top"), patch: { link: { to: "https://example.com" } } }]).ok).toBe(true);
    expect(run(linked, planned.operations).ok).toBe(true);
    const pasted = linked.current.manifest.pages[0]!.nodes.find((node) => node.id.value === planned.id_map.heading)!;
    expect(pasted.text?.runs?.[0]?.link).toBe("page:page-1");
    expect(nestedLinks(linked.current)).toContainEqual({ outer: "top", inner: planned.id_map.heading, start: 0, end: 2 });
  });

  it("undo of a deletion always works", () => {
    const s = store();
    expect(run(s, [{ kind: "UpdateNode", id: parseId("heading"), patch: { link: { to: "page:page-1" } } }]).ok).toBe(true);
    expect(run(s, [{ kind: "DeletePage", id: parseId("page-1"), replacement_page: { id: parseId("page-new"), name: "New" } }]).ok).toBe(true);
    expect(s.undo().ok).toBe(true);
  });
});
