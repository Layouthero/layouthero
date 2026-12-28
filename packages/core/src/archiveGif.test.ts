import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, gifInfo, packArchive, parseId, unpackArchiveBytes, type Document } from "./index";

const gifBytes = (): Uint8Array => {
  const cases = JSON.parse(readFileSync(new URL("./__fixtures__/gif-cases.json", import.meta.url), "utf8")) as { name: string; bytes: string }[];
  return Uint8Array.from(Buffer.from(cases.find((c) => c.name === "two-frames")!.bytes, "base64"));
};

describe("a GIF in an archive", () => {
  it("is written and read with its own bytes and type", async () => {
    const bytes = gifBytes();
    const sha = createHash("sha256").update(bytes).digest("hex");
    const info = gifInfo(bytes)!;
    const document: Document = {
      manifest: {
        format_version: FORMAT_VERSION,
        document_id: parseId("doc-1"),
        project_id: parseId("proj-1"),
        title: "T",
        created_at: "2026-12-25T00:00:00Z",
        updated_at: "2026-12-25T00:00:00Z",
        pages: [],
        active_branch: null,
        revision: 1,
      },
      tokens: [],
      components: [],
      animated_pictures: [sha],
    };
    const packed = await packArchive({
      document,
      assets: { [sha]: bytes },
      manifest: { assets: { [sha]: { sha256: sha, mime_type: "image/gif", byte_size: bytes.length, dimensions: { width: info.width, height: info.height } } } },
    });
    expect(packed.ok, packed.errors.join("; ")).toBe(true);
    expect(packed.bytes).toBeDefined();
    const unpacked = await unpackArchiveBytes(packed.bytes!);
    expect(unpacked.ok, unpacked.errors.join("; ")).toBe(true);
    expect(unpacked.archive?.assets[sha]).toEqual(bytes);
    expect(unpacked.archive?.manifest.assets[sha]).toMatchObject({ mime_type: "image/gif", byte_size: bytes.length });
  });
});
