import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/v41-structure/structure.json";
import { parseDocumentJson, type Document } from "./index";
import { planClipboardPaste, serializeClipboard } from "./clipboard";

function loaded(): Document {
  const raw = JSON.parse(JSON.stringify(cases)) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
  const nodes = raw.manifest.pages[0]!.nodes;
  nodes.find((node) => node.id === "heading")!.overrides = { "child.link": { to: "page:gone" } };
  nodes.find((node) => node.id === "content")!.link = { to: "node:heading" };
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

let counter = 0;

describe("paste through the shared link walk", () => {
  it("keeps an override link in the same project and drops it, counted, in another", () => {
    const document = loaded();
    counter = 0;
    const same = planClipboardPaste({
      document, pageId: "page-1", payload: serializeClipboard(document, "page-1", ["heading"]),
      idFactory: () => ({ value: `copy-${counter++}` }),
    });
    if (!same.ok) throw new Error(same.message);
    const sameCopy = same.operations.find((op): op is Extract<(typeof same)["operations"][number], { kind: "CreateNode" }> => op.kind === "CreateNode" && op.node.id.value === same.id_map.heading)!.node;
    expect(sameCopy.overrides["child.link"]).toEqual({ to: "page:gone" });

    const other = JSON.parse(JSON.stringify(document)) as Document;
    other.manifest.document_id = { value: "other-doc" };
    other.manifest.project_id = { value: "other-project" };
    counter = 0;
    const planned = planClipboardPaste({
      document: other, pageId: "page-1", payload: serializeClipboard(document, "page-1", ["heading"]),
      idFactory: () => ({ value: `other-${counter++}` }),
    });
    if (!planned.ok) throw new Error(planned.message);
    const copy = planned.operations.find((op): op is Extract<(typeof planned)["operations"][number], { kind: "CreateNode" }> => op.kind === "CreateNode" && op.node.id.value === planned.id_map.heading)!.node;
    expect(copy.overrides["child.link"]).toBeUndefined();
    expect(planned.site_links_removed).toBeGreaterThanOrEqual(1);
  });
});
