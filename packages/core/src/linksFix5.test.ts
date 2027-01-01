import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/v41-structure/structure.json";
import { diffLibraryRecords, libraryRecordsOf, parseDocumentJson, siteLinksOf, type Document } from "./index";
import { DocumentStore } from "./index";

function loaded(): Document {
  const raw = JSON.parse(JSON.stringify(cases)) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

describe("publication does not store removed links", () => {
  it("lists them before publishing, stores none, and the live library then matches the release", () => {
    const document = loaded();
    document.components[0]!.nodes[0]!.link = { to: "page:page-1" };
    expect(siteLinksOf(document.components)).toContainEqual(
      expect.objectContaining({ target: "page:page-1" }),
    );
    const store = new DocumentStore({ document });
    const result = store.applyBatch(
      { expected_revision: store.current.manifest.revision, operations: [{ kind: "PublishLibraryRelease", version: "1.0.0" }] },
      { id: "me", kind: "owner", scopes: ["write"] },
    );
    expect(result.ok).toBe(true);
    const release = store.current.library!.releases[0]!;
    expect("removed_site_links" in release).toBe(false);
    expect(diffLibraryRecords(release.manifest.components, libraryRecordsOf(store.current.components))).toEqual([]);
  });
});
