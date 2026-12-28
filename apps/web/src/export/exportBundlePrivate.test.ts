import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EMOJI_FONT, EMOJI_FONT_FILE, FORMAT_VERSION, parseId, sha256Hex, unpackArchiveBytes, type Document, type Node } from "@layouthero/core";
import { keepEmojiFont } from "@layouthero/renderer";
import { buildExportBundle, type ExportFileEntry } from "./exportBundle.ts";
import { readZip } from "./zip.ts";

const SHARED_PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 1, 2, 3]);
const PRIVATE_PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 4, 5, 6]);

function layer(id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind,
    name: extra.name ?? id,
    parent_id: parent ? parseId(parent) : null,
    children: extra.children ?? [],
    visible: true,
    locked: false,
    geometry: extra.geometry ?? { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: extra.asset_ref ?? null,
    component_ref: null,
    overrides: {},
    semantic_role: extra.semantic_role ?? null,
    ...(extra.text !== undefined ? { text: extra.text } : {}),
  };
}

async function hashes(): Promise<{ shared: string; priv: string }> {
  return { shared: await sha256Hex(SHARED_PNG), priv: await sha256Hex(PRIVATE_PNG) };
}

function secretDocument({ shared, priv }: { shared: string; priv: string }): Document {
  const home = layer("home", "frame", null, { name: "Home", children: [parseId("public-text"), parseId("shared-photo")] });
  const secret = layer("secret-frame", "frame", null, {
    name: "SECRET frame",
    semantic_role: "private",
    children: [parseId("secret-text"), parseId("private-photo")],
  });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-secret"),
      project_id: parseId("proj-secret"),
      title: "Secret",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [
            home,
            layer("public-text", "text", "home", { text: { characters: "Hello", font_size: 14, font_id: "inter-regular-4.0" } }),
            layer("shared-photo", "image", "home", { name: "Shared", asset_ref: shared }),
            secret,
            layer("secret-text", "text", "secret-frame", { name: "SECRET text", text: { characters: "SECRET words", font_size: 14, font_id: "inter-regular-4.0" } }),
            layer("private-photo", "image", "secret-frame", { name: "SECRET photo", asset_ref: priv }),
          ],
          ordered_root_ids: [home.id, secret.id],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function publicDocument(): Document {
  const home = layer("home", "frame", null, { name: "Home", children: [parseId("public-text")] });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-public"),
      project_id: parseId("proj-public"),
      title: "Public",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [home, layer("public-text", "text", "home", { text: { characters: "Hello", font_size: 14, font_id: "inter-regular-4.0" } })],
          ordered_root_ids: [home.id],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

async function session({ shared, priv }: { shared: string; priv: string }) {
  return {
    listAssets: async () => ({
      ok: true as const,
      value: {
        assets: [
          { sha256: shared, mimeType: "image/png", byteSize: SHARED_PNG.byteLength, width: 1, height: 1, license: "CC-BY-4.0", source: "https://example.test/shared", bytes: SHARED_PNG },
          { sha256: priv, mimeType: "image/png", byteSize: PRIVATE_PNG.byteLength, width: 1, height: 1, license: "CC-BY-4.0", source: "https://example.test/private", bytes: PRIVATE_PNG },
        ],
      },
    }),
  };
}

const bytesOf = (file: ExportFileEntry): Uint8Array => file.bytes ?? new TextEncoder().encode(file.text ?? "");

async function build(document: Document, options?: { includePrivate?: boolean }) {
  const result = await buildExportBundle(document, (await session(await hashes())) as never, undefined, undefined, undefined, options);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe("buildExportBundle and private layers", () => {
  it("leaves private layers out of every file and zip, but not out of the .lhproj", async () => {
    const ids = await hashes();
    const bundle = await build(secretDocument(ids));
    expect(bundle.includesPrivate).toBe(false);
    expect(bundle.leftOut.map((entry) => entry.id)).toEqual(["secret-frame"]);
    expect(bundle.assetCount).toBe(1);
    for (const file of bundle.files) {
      if (file.kind === "lhproj") continue;
      const text = new TextDecoder("latin1").decode(bytesOf(file));
      expect(text, file.path).not.toContain("SECRET");
      expect(text, file.path).not.toContain(ids.priv);
      if (file.kind === "zip") {
        for (const entry of readZip(file.bytes!)) {
          const decoded = new TextDecoder("latin1").decode(entry.bytes);
          expect(decoded, `${file.path}!${entry.path}`).not.toContain("SECRET");
          expect(decoded, `${file.path}!${entry.path}`).not.toContain(ids.priv);
        }
      }
    }
    expect(bundle.manifest.files.map((f) => f.path)).not.toContain(`assets/${ids.priv}.png`);
    expect(bundle.manifest.files.map((f) => f.path)).toContain(`assets/${ids.shared}.png`);
    // The .lhproj is the person's own copy: it holds everything, private layers and both images.
    const archive = bundle.files.find((f) => f.kind === "lhproj")!;
    const unpacked = await unpackArchiveBytes(archive.bytes!);
    expect(unpacked.ok).toBe(true);
    expect(JSON.stringify(unpacked.archive!.document)).toContain("SECRET");
    expect(Object.keys(unpacked.archive!.assets)).toEqual(expect.arrayContaining([ids.shared, ids.priv]));
    expect(bundle.diagnostics.map((d) => d.message).join("\n")).not.toContain("SECRET");
  });

  it("with includePrivate the private layers and both images are written, and leftOut still lists them", async () => {
    const ids = await hashes();
    const bundle = await build(secretDocument(ids), { includePrivate: true });
    expect(bundle.includesPrivate).toBe(true);
    expect(bundle.leftOut.map((entry) => entry.id)).toEqual(["secret-frame"]);
    expect(bundle.assetCount).toBe(2);
    const html = bundle.files.find((f) => f.kind === "html")!.text!;
    expect(html).toContain("SECRET");
    expect(bundle.manifest.files.map((f) => f.path)).toContain(`assets/${ids.priv}.png`);
  });

  it("an emoji that only a private layer shows takes no emoji font with it", async () => {
    const ids = await hashes();
    const document: Document = {
      ...secretDocument(ids),
      script_fonts: { emoji: true },
      manifest: {
        ...secretDocument(ids).manifest,
        required_features: ["text.emoji.1"],
        pages: secretDocument(ids).manifest.pages.map((page) => ({
          ...page,
          nodes: page.nodes.map((node) => (node.id.value === "secret-text" ? { ...node, text: { characters: "SECRET 😀", font_size: 14, font_id: "inter-regular-4.0" } } : node)),
        })),
      },
    };
    keepEmojiFont(EMOJI_FONT.sha256, new Uint8Array(readFileSync(path.join(__dirname, "../../../../packages/core/src/__fixtures__/fonts/box-color.ttf"))));
    const loader = async () => new Map();
    const buildWith = async (includePrivate?: boolean) => {
      const result = await buildExportBundle(document, (await session(ids)) as never, undefined, undefined, loader, { includePrivate });
      if (!result.ok) throw new Error(result.error);
      return result.value;
    };
    const bundle = await buildWith();
    expect(bundle.manifest.files.map((f) => f.path)).not.toContain(`fonts/${EMOJI_FONT_FILE}`);
    expect(bundle.files.map((f) => f.path)).not.toContain(`fonts/${EMOJI_FONT_FILE}`);
    for (const file of bundle.files) {
      if (file.kind === "lhproj") continue;
      const text = new TextDecoder("latin1").decode(bytesOf(file));
      expect(text, file.path).not.toContain("😀");
      expect(text, file.path).not.toContain("lh-emoji");
    }
    expect(bundle.diagnostics.map((d) => d.message).join("\n")).not.toContain("😀");
    // With the private layers included the emoji font travels, cut to the design's signs.
    const included = await buildWith(true);
    expect(included.manifest.files.map((f) => f.path)).toContain(`fonts/${EMOJI_FONT_FILE}`);
    expect(included.files.find((f) => f.kind === "html")!.text).toContain('<span class="lh-emoji">😀</span>');
  });

  it("without private layers both choices give the same bytes", async () => {
    const plain = await build(publicDocument());
    const included = await build(publicDocument(), { includePrivate: true });
    expect(included.includesPrivate).toBe(true);
    expect(plain.includesPrivate).toBe(false);
    expect(plain.leftOut).toEqual([]);
    expect(included.leftOut).toEqual([]);
    expect(included.files.map((f) => f.path)).toEqual(plain.files.map((f) => f.path));
    for (const [index, file] of plain.files.entries()) {
      expect(Buffer.from(bytesOf(included.files[index]!)).equals(Buffer.from(bytesOf(file))), file.path).toBe(true);
    }
  });
});
