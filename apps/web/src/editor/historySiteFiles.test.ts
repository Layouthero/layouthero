import { afterEach, describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, type Document } from "@layouthero/core";
import { resetLocaleCacheForTests, setLocale } from "../i18n/index.ts";
import { compareRevisionDocuments } from "./history.ts";

function makeDoc(): Document {
  const parsed = parseDocumentJson(
    JSON.stringify({
      manifest: {
        format_version: 1,
        document_id: "doc-1",
        project_id: "proj-1",
        title: "Site",
        created_at: "2026-12-28T00:00:00.000Z",
        updated_at: "2026-12-28T00:00:00.000Z",
        active_branch: null,
        revision: 1,
        pages: [{ id: "page-1", name: "Home", nodes: [], ordered_root_ids: [] }],
      },
      tokens: [],
      components: [],
    }),
  );
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

describe("comparing two versions with custom site files", () => {
  afterEach(() => {
    resetLocaleCacheForTests();
  });

  it("reports files added, removed and changed by path in EN and PL", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const r1 = store.current;
    store.applyBatch({
      expected_revision: 1,
      operations: [
        { kind: "PutSiteFile", path: "llms.txt", text: "v1" },
        { kind: "PutSiteFile", path: "robots.txt", text: "Allow: /" },
      ],
    });
    const r2 = store.current;
    store.applyBatch({
      expected_revision: 2,
      operations: [
        { kind: "PutSiteFile", path: "llms.txt", text: "v2" },
        { kind: "DeleteSiteFile", path: "robots.txt" },
        { kind: "PutSiteFile", path: ".well-known/security.txt", text: "sec" },
      ],
    });
    const r3 = store.current;

    setLocale("en");
    const cmp = compareRevisionDocuments({ revision: 3, document: r3 }, { revision: 2, document: r2 });
    expect(cmp.onlyCurrent).toEqual(["site file .well-known/security.txt"]);
    expect(cmp.onlySelected).toEqual(["site file robots.txt"]);
    expect(cmp.changed).toEqual(["site file llms.txt"]);

    const fromEmpty = compareRevisionDocuments({ revision: 2, document: r2 }, { revision: 1, document: r1 });
    expect(fromEmpty.onlyCurrent).toEqual(["site file llms.txt", "site file robots.txt"]);
    expect(fromEmpty.changed).toEqual([]);

    setLocale("pl");
    const cmpPl = compareRevisionDocuments({ revision: 3, document: r3 }, { revision: 2, document: r2 });
    expect(cmpPl.onlyCurrent).toEqual(["plik witryny .well-known/security.txt"]);
    expect(cmpPl.onlySelected).toEqual(["plik witryny robots.txt"]);
    expect(cmpPl.changed).toEqual(["plik witryny llms.txt"]);
  });
});
