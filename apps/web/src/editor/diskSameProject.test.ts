import { describe, expect, it } from "vitest";
import { encodeArchiveBytes } from "@layouthero/core";
import { holdSameProject } from "./lhprojDownload.ts";

const archive = (document: string, manifest = '{"document":{"sha256":"a","byte_size":1,"title":"T"}}') =>
  encodeArchiveBytes([
    { name: "manifest.json", data: new TextEncoder().encode(manifest) },
    { name: "document.json", data: new TextEncoder().encode(document) },
    { name: "assets/x", data: new Uint8Array([1, 2, 3]) },
  ]);

/** "The file holds this project": what may differ in the writing of it, and what may not. */
describe("holdSameProject", () => {
  const mine = archive('{"nodes":[{"name":"one","width":1}]}');

  it("takes another order of keys, an empty field written out and the digests of that writing as the same", () => {
    const stored = archive('{"nodes":[{"width":1,"text":null,"name":"one"}]}', '{"document":{"title":"T","byte_size":9,"sha256":"b"}}');
    expect(holdSameProject(mine, stored)).toBe(true);
  });

  it.each([
    ["another value", archive('{"nodes":[{"name":"two","width":1}]}')],
    ["a field this build does not know", archive('{"nodes":[{"name":"one","width":1,"added_by_another":7}]}')],
    ["another title in the manifest", archive('{"nodes":[{"name":"one","width":1}]}', '{"document":{"title":"U"}}')],
    ["bytes that are no archive", new TextEncoder().encode("changed outside")],
  ])("does not take %s as the same", (_what, other) => {
    expect(holdSameProject(mine, other)).toBe(false);
  });
});
