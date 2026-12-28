import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gifInfo, parseDocumentJson, validateImage } from "./index";

const still = (): Uint8Array => {
  const cases = JSON.parse(readFileSync(new URL("./__fixtures__/gif-cases.json", import.meta.url), "utf8")) as { name: string; bytes: string }[];
  return Uint8Array.from(Buffer.from(cases.find((c) => c.name === "still")!.bytes, "base64"));
};

describe("a GIF that is not in the list is a still picture", () => {
  it("opens, with its size from the logical screen", () => {
    const bytes = still();
    expect(gifInfo(bytes)).toMatchObject({ width: 4, height: 3, frames: 1 });
    expect(validateImage(bytes)).toMatchObject({ ok: true, info: { mime_type: "image/gif", width: 4, height: 3 } });
  });

  it("a listed hash without its asset is a note, not an error", () => {
    const document = {
      manifest: {
        format_version: 1,
        document_id: "doc-1",
        project_id: "proj-1",
        title: "T",
        created_at: "2026-12-25T00:00:00Z",
        updated_at: "2026-12-25T00:00:00Z",
        pages: [],
        active_branch: null,
        revision: 1,
      },
      tokens: [],
      components: [],
      animated_pictures: ["a".repeat(64)],
    };
    const parsed = parseDocumentJson(JSON.stringify(document));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.animated_pictures).toEqual(["a".repeat(64)]);
  });
});
