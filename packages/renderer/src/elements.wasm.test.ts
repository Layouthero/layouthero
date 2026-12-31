// The tags and roles of a layer (export.elements.1) are keys the engine knows: a layer with them is drawn like
// any other, at 1x, 2x and 3x. A key the engine does not know would be reported, and the layer left undrawn;
// that the key lists hold `element` is proven on the wire form in `adapter/src/projection.rs`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseDocumentJson, type Document } from "@layouthero/core";
import { openRustRenderer } from "./index";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const wasmPath = path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

/** The committed project file of the feature: tags on frames and texts, a component and a changed instance. */
const tagged = (): Document => {
  const parsed = parseDocumentJson(fs.readFileSync(path.join(repo, "packages/core/src/__fixtures__/v41-structure/structure.json"), "utf8"));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
};

const nodes = (document: Document) => [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)];

const bare = (): Document => {
  const document = tagged();
  for (const node of nodes(document)) delete node.element;
  return document;
};

describe.skipIf(!fs.existsSync(wasmPath))("export.elements.1 on the canvas", () => {
  it("draws a layer with a tag or a role as without it, at every scale, and reports no unknown field", async () => {
    const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      expect(nodes(tagged()).filter((node) => node.element).length).toBeGreaterThan(10);
      for (const scale of [1, 2, 3]) {
        const options = { profile: "shapes" as const, region: { x: 0, y: 0, width: 360 * scale, height: 480 * scale, scale } };
        const seen = (document: Document) => {
          const frame = renderer.projectFrame!(document, 360, 480, options);
          return { codes: frame.diagnostics.map((item) => item.code), rgba: Buffer.from(frame.rgba.slice()) };
        };
        const with_ = seen(tagged());
        const without = seen(bare());
        expect(with_.codes, `scale ${scale}`).not.toContain("UNSUPPORTED_FIELD");
        expect(with_.rgba.equals(without.rgba), `scale ${scale}`).toBe(true);
      }
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});
