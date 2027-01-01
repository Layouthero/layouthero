import { describe, expect, it } from "vitest";
import { decodeArchiveBytes, packArchive, sha256Hex } from "./index";

const iconBytes = new Uint8Array([1, 2, 3]);
const imageBytes = new Uint8Array([4, 5, 6, 7]);

describe("site and web pictures in an archive", () => {
  it("lists the site icon and the social picture among the dependencies", async () => {
    const ICON = await sha256Hex(iconBytes);
    const IMAGE = await sha256Hex(imageBytes);
    const document = {
      manifest: {
        format_version: 1,
        document_id: { value: "doc-1" },
        project_id: { value: "proj-1" },
        title: "Search",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
        active_branch: null,
        revision: 1,
        site: { url: "https://example.com", icon: { asset_ref: ICON } },
        pages: [{ id: { value: "page-1" }, name: "Home", nodes: [], ordered_root_ids: [], web: { path: "index", image: { asset_ref: IMAGE } } }],
      },
      tokens: [],
      components: [],
    };
    const manifest = (sha: string, size: number) => ({ sha256: sha, mime_type: "image/png", byte_size: size, dimensions: { width: 1, height: 1 } });
    const packed = await packArchive({
      document,
      assets: { [ICON]: iconBytes, [IMAGE]: imageBytes },
      manifest: { assets: { [ICON]: manifest(ICON, iconBytes.byteLength), [IMAGE]: manifest(IMAGE, imageBytes.byteLength) } },
    });
    expect(packed.ok, packed.errors.join("; ")).toBe(true);
    expect(packed.bytes).toBeDefined();
    const decoded = decodeArchiveBytes(packed.bytes!);
    const archiveManifest = JSON.parse(new TextDecoder().decode(decoded.entries.find((entry) => entry.name === "manifest.json")!.data)) as { dependencies: { assets: string[] } };
    expect(archiveManifest.dependencies.assets).toEqual(expect.arrayContaining([ICON, IMAGE]));
  });
});
