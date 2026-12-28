/**
 * @vitest-environment node
 *
 * The layout-only engine (no pixels) must give the boxes `projectShapes` gives, which is what Review,
 * Export and Deliver judged before, and what the command line still judges.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CJK_FONTS, DocumentStore, EMOJI_FONT, PINNED_FONT_ID, type Document, type Node } from "@layouthero/core";
import { keepCjkFont, keepEmojiFont, keepFontFile, type RustRenderer } from "@layouthero/renderer";
import { projectLayoutBoxes } from "@layouthero/quality";
import { ALL_KITS, instantiateStarterKit } from "../kits/starterKits.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { layoutOnlyEngine } from "./layoutProjections.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const fixture = (name: string) => new Uint8Array(fs.readFileSync(path.join(repoDir, "packages/core/src/__fixtures__/fonts", name)));
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

async function both(document: Document) {
  const renderer: RustRenderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  try {
    return { before: projectLayoutBoxes(renderer, document), after: projectLayoutBoxes(layoutOnlyEngine(renderer), document) };
  } finally {
    renderer.dispose();
  }
}

/** A kit whose pinned release has longer words than its components have now, in copies that take their size. */
function pinnedOlder(): Document {
  const kit = ALL_KITS.map((entry) => instantiateStarterKit(entry.id, "Pinned")).find((document) =>
    document.manifest.pages.some((page) => page.nodes.some((node) => node.kind === "instance")),
  )!;
  const store = new DocumentStore({ document: kit });
  const published = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "PublishLibraryRelease", version: "v1" }] });
  if (!published.ok) throw new Error(published.error.message);
  const document = structuredClone(store.getDocument() as Document);
  const release = document.library!.releases[0]!;
  for (const component of [...document.components, ...release.components]) {
    const root = component.nodes.find((node) => node.id.value === component.root_node_id.value)!;
    root.layout = { kind: "row", gap: 8, padding: { top: 8, right: 16, bottom: 8, left: 16 }, align: "center" };
    root.size_mode = ["hug", "hug"];
    for (const node of component.nodes) if (node !== root) node.size_mode = ["hug", "hug"];
    for (const variant of component.variants ?? []) variant.properties = {};
  }
  for (const component of release.components) {
    for (const node of component.nodes) {
      node.geometry = { ...node.geometry, width: node.geometry.width + 40, height: node.geometry.height + 12 };
      if (node.text) node.text = { ...node.text, characters: `${node.text.characters} and more of it` };
    }
  }
  // Copies that take the size of their component, so the pinned one shows in the boxes and not only in the pixels.
  for (const node of document.manifest.pages.flatMap((page) => page.nodes)) {
    if (node.kind !== "instance") continue;
    node.size_mode = ["hug", "hug"];
    delete node.width_overrides;
    node.overrides = {};
  }
  document.library!.pin = "v1";
  return document;
}

const words = (id: string, characters: string, more: Partial<Node> = {}, text: Record<string, unknown> = {}) => ({
  ...layer("text", id, [10, 10, 180, 40], { inside: "Card", rgb: [0, 0, 0], text: { characters, font_size: 18, font_id: PINNED_FONT_ID, ...text } }),
  ...more,
});

const card = (nodes: ReturnType<typeof words>[]) =>
  documentOf("Words", [[layer("frame", "Card", [0, 0, 220, 400], { rgb: [255, 255, 255] }), ...nodes]]);

withWasm("the layout-only engine gives the boxes of projectShapes", () => {
  it("under a pinned library release", async () => {
    const pinned = pinnedOlder();
    const free = structuredClone(pinned);
    delete free.library!.pin;
    const { before, after } = await both(pinned);
    // The pin shows in the boxes, so this fixture can tell the two engines apart.
    expect((await both(free)).before).not.toEqual(before);
    expect(after).toEqual(before);
  }, 60_000);

  it.each(ALL_KITS.map((kit) => kit.id))("for the kit %s", async (kitId) => {
    const { before, after } = await both(instantiateStarterKit(kitId, "Boxes"));
    expect(before.some((view) => view.boxes.length > 0)).toBe(true);
    expect(after).toEqual(before);
  }, 60_000);

  it("for right-to-left, emoji, Japanese, Korean and project font text", async () => {
    keepEmojiFont(EMOJI_FONT.sha256, fixture("box-color.ttf"));
    for (const font of CJK_FONTS) keepCjkFont(font, fixture("box-cjk.ttf"));
    const sha = "a".repeat(64);
    keepFontFile(sha, fixture("box-regular.ttf"));
    const texts = [
      words("Rtl", "שלום עולם مرحبا", {}, { direction: "rtl", ligatures: true }),
      words("Emoji", "Hello 👋🏽 👨‍👩‍👧 world"),
      words("Japanese", "漢字とかな、長い文章です。折り返します。"),
      words("Korean", "한국어 텍스트는 여러 줄로 나뉩니다"),
      words("Own", "Words in a project font", {}, { font_id: sha }),
    ];
    for (const script of [{ emoji: true as const, cjk: "ja" as const }, { emoji: true as const, cjk: "ko" as const }]) {
      const { before, after } = await both({ ...card(texts), script_fonts: script, fonts: [{ sha256: sha, family: "Box", weight: 400, style: "normal" }] } as Document);
      expect(after).toEqual(before);
    }
  }, 60_000);
});
