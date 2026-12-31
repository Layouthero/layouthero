// What a screen reader hears (export.reading.1) is a key the engine knows: a layer with it is drawn like any
// other, at 1x, 2x and 3x. The language of the project or of a page goes to the shaper, and only a chosen one.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseDocumentJson, type Document } from "@layouthero/core";
import { openRustRenderer } from "./index";
import { diffDocuments } from "./sync";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const wasmPath = path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

/** A page with one text whose letters Romanian writes its own way, and pictures that may be described. */
const project = (change: (document: Document) => void = () => {}): Document => {
  const cases = JSON.parse(fs.readFileSync(path.join(repo, "packages/core/src/__fixtures__/screen-reader-cases.json"), "utf8")) as { document: unknown };
  const parsed = parseDocumentJson(JSON.stringify(cases.document));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const document = parsed.value;
  const title = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "title")!;
  title.text!.characters = "\u015f \u0163 \u015e";
  title.paint = { kind: "solid", r: 0, g: 0, b: 0, a: 255 };
  change(document);
  return document;
};

const nodes = (document: Document) => [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)];
/** Takes the descriptions of the layers on the page away; components stay, so that the diff compares layers. */
const unsaid = (document: Document) => {
  for (const node of document.manifest.pages.flatMap((page) => page.nodes)) delete node.accessibility;
};

describe("what the diff of the canvas sees (export.reading.1)", () => {
  it("draws nothing again for a description, and everything for a language", () => {
    expect(diffDocuments(project(unsaid), project())).toMatchObject({ structural: false, changes: [] });
    expect(diffDocuments(project(), project((document) => (document.manifest.language = "ro"))).structural).toBe(true);
    expect(diffDocuments(project(), project((document) => (document.manifest.pages[0]!.language = "ro"))).structural).toBe(true);
  });
});

describe.skipIf(!fs.existsSync(wasmPath))("export.reading.1 on the canvas", () => {
  it("draws a described layer as before and a chosen language with its own letters, at every scale", async () => {
    const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      expect(nodes(project()).filter((node) => node.accessibility).length).toBeGreaterThan(5);
      for (const scale of [1, 2, 3]) {
        const options = { profile: "shapes" as const, region: { x: 0, y: 0, width: 320 * scale, height: 260 * scale, scale } };
        const seen = (document: Document) => {
          const frame = renderer.projectFrame!(document, 320, 260, options);
          return { codes: frame.diagnostics.map((item) => item.code), rgba: Buffer.from(frame.rgba.slice()) };
        };
        const plain = seen(project(unsaid));
        const described = seen(project());
        expect(described.codes, `scale ${scale}`).not.toContain("UNSUPPORTED_FIELD");
        expect(described.rgba.equals(plain.rgba), `scale ${scale}`).toBe(true);
        const romanian = seen(project((document) => (document.manifest.language = "ro")));
        expect(romanian.codes, `scale ${scale}`).not.toContain("UNSUPPORTED_FIELD");
        expect(romanian.rgba.equals(plain.rgba), `scale ${scale}`).toBe(false);
        const page = seen(project((document) => {
          document.manifest.language = "en";
          document.manifest.pages[0]!.language = "ro";
        }));
        expect(page.rgba.equals(romanian.rgba), `scale ${scale}`).toBe(true);
        // The same document again, without the choice: the first picture comes back.
        expect(seen(project()).rgba.equals(plain.rgba), `scale ${scale}`).toBe(true);
      }
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});
