import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/v41-structure/structure.json";
import { DocumentStore, parseDocumentJson, type Document } from "./index";
import { planClipboardPaste, serializeClipboard } from "./clipboard";

function loaded(): Document {
  const raw = JSON.parse(JSON.stringify(cases)) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
  const nodes = raw.manifest.pages[0]!.nodes;
  nodes.find((node) => node.id === "content")!.link = { to: "node:heading" };
  nodes.find((node) => node.id === "heading")!.link = { to: "page:page-1" };
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

let counter = 0;

describe("copying layers with links", () => {
  it("points a copied link at its own copy in the same project", () => {
    const document = loaded();
    counter = 0;
    const planned = planClipboardPaste({
      document, pageId: "page-1", payload: serializeClipboard(document, "page-1", ["content"]),
      idFactory: () => ({ value: `copy-${counter++}` }),
    });
    if (!planned.ok) throw new Error(planned.message);
    const copy = planned.operations.find((op): op is Extract<(typeof planned)["operations"][number], { kind: "CreateNode" }> => op.kind === "CreateNode" && op.node.id.value === planned.id_map.content)!.node;
    expect(copy.link).toEqual({ to: `node:${planned.id_map.heading}` });
    expect(planned.site_links_removed ?? 0).toBe(0);
  });

  it("drops a link whose target is not in another project and counts it", () => {
    const document = loaded();
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "heading")!.link = { to: "node:sign-up" };
    const other = JSON.parse(JSON.stringify(document)) as Document;
    other.manifest.document_id = { value: "other-doc" };
    other.manifest.project_id = { value: "other-project" };
    other.manifest.pages[0]!.nodes = other.manifest.pages[0]!.nodes.filter((node) => node.id.value !== "heading" && node.id.value !== "sign-up");
    other.manifest.pages[0]!.ordered_root_ids = other.manifest.pages[0]!.nodes.filter((node) => node.parent_id === null).map((node) => node.id);
    const planned = planClipboardPaste({
      document: other, pageId: "page-1", payload: serializeClipboard(document, "page-1", ["heading"]),
      idFactory: () => ({ value: `other-${counter++}` }),
    });
    if (!planned.ok) throw new Error(planned.message);
    const copy = planned.operations.find((op): op is Extract<(typeof planned)["operations"][number], { kind: "CreateNode" }> => op.kind === "CreateNode" && op.node.id.value === planned.id_map.heading)!.node;
    expect(copy.link).toBeUndefined();
    expect(planned.site_links_removed).toBeGreaterThanOrEqual(1);
  });

  it("keeps pages and layers apart: a page link is not saved by a layer of that id", () => {
    const document = loaded();
    const nodes = document.manifest.pages[0]!.nodes;
    nodes.find((node) => node.id.value === "heading")!.link = { to: "page:gone-page" };
    nodes.find((node) => node.id.value === "sign-up")!.link = { to: "node:page-1" };
    const other = JSON.parse(JSON.stringify(document)) as Document;
    other.manifest.document_id = { value: "other-doc" };
    other.manifest.project_id = { value: "other-project" };
    // The other project has a layer called "gone-page" and no page of that id, and a page "page-1" but no layer of it.
    const spare = other.manifest.pages[0]!.nodes.find((node) => node.id.value === "heading")!;
    spare.id = { value: "gone-page" };
    for (const node of other.manifest.pages[0]!.nodes) node.children = node.children.map((child) => (child.value === "heading" ? { value: "gone-page" } : child));
    delete spare.link;
    const planned = planClipboardPaste({
      document: other, pageId: "page-1", payload: serializeClipboard(document, "page-1", ["heading", "sign-up"]),
      idFactory: () => ({ value: `apart-${counter++}` }),
    });
    if (!planned.ok) throw new Error(planned.message);
    for (const id of [planned.id_map.heading, planned.id_map["sign-up"]]) {
      const copy = planned.operations.find((op): op is Extract<(typeof planned)["operations"][number], { kind: "CreateNode" }> => op.kind === "CreateNode" && op.node.id.value === id)!.node;
      expect(copy.link).toBeUndefined();
    }
    expect(planned.site_links_removed).toBe(2);
  });

  it("drops and counts a link that lost its target when the layer is cut and pasted in the same document", () => {
    const document = loaded();
    const cut = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "heading")!;
    cut.link = { to: "node:gone" };
    const payload = serializeClipboard(document, "page-1", ["heading"]);
    const store = new DocumentStore({ document });
    const actor = { id: "me", kind: "owner" as const, scopes: ["write" as const] };
    const removed = store.applyBatch({ expected_revision: store.current.manifest.revision, operations: [{ kind: "DeleteNode", id: cut.id }] }, actor);
    expect(removed.ok).toBe(true);
    const planned = planClipboardPaste({ document: store.current, pageId: "page-1", payload, idFactory: () => ({ value: `cut-${counter++}` }) });
    if (!planned.ok) throw new Error(planned.message);
    expect(planned.site_links_removed).toBe(1);
    const pasted = store.applyBatch({ expected_revision: store.current.manifest.revision, operations: planned.operations }, actor);
    expect(pasted.ok).toBe(true);
    expect(store.current.manifest.pages[0]!.nodes.find((node) => node.id.value === planned.id_map.heading)!.link).toBeUndefined();
  });

  it("removes internal links when a library release is published", () => {
    const document = loaded();
    document.components[0]!.nodes[0]!.link = { to: "node:card-title" };
    const store = new DocumentStore({ document });
    const result = store.applyBatch(
      { expected_revision: store.current.manifest.revision, operations: [{ kind: "PublishLibraryRelease", version: "1.0.0" }] },
      { id: "me", kind: "owner", scopes: ["write"] },
    );
    expect(result.ok).toBe(true);
    const release = store.current.library!.releases[0]!;
    expect(release.components[0]!.nodes[0]!.link).toBeUndefined();
    expect("removed_site_links" in release).toBe(false);
  });
});
