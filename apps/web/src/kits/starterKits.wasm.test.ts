/**
 * @vitest-environment node
 * Every text of every starter kit is drawn by the real engine.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { validateStrict, type Document } from "@layouthero/core";
import { auditDocument } from "@layouthero/quality";
import { collectAuditOptions } from "../canvas/auditInputs.ts";
import { widthViewDocument } from "../canvas/widthViews.ts";
import { EXAMPLE_PICTURES, exampleDocument, type ExampleId } from "./examples.ts";
import { ALL_KITS, instantiateStarterKit } from "./starterKits.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

withWasm("starter kits on the real engine", () => {
  it.each(ALL_KITS.map((kit) => kit.id))("%s shows its text", async (id) => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const document = instantiateStarterKit(id, "Ada Example");
      const texts = document.manifest.pages[0].nodes.filter((node) => node.kind === "text" && node.visible).map((node) => node.id.value);
      expect(texts.length).toBeGreaterThan(0);
      const scene = renderer.projectShapes(document, 1440, 900);
      expect(texts.filter((text) => !scene.nodes.find((node) => node.id === text)?.painted)).toEqual([]);
    } finally {
      renderer.dispose();
    }
  });

  const examples: ExampleId[] = ["example-landing", "example-dashboard", "example-mobile", "example-first"];
  const audit = async (document: Document) =>
    auditDocument(document, await collectAuditOptions(document, undefined, () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)))));

  it.each(examples.flatMap((id) => (["pl", "en"] as const).map((locale) => [id, locale] as const)))(
    "%s in %s is a finished design: valid, and the audit finds nothing",
    async (id, locale) => {
      const document = exampleDocument(id, locale);
      expect(validateStrict(document)).toMatchObject({ ok: true });
      const report = await audit(document);
      expect(report.issues.map((issue) => `${issue.ruleId}: ${issue.message}`)).toEqual([]);
    },
    60_000,
  );

  it.each((["example-landing", "example-dashboard"] as const).flatMap((id) => (["pl", "en"] as const).flatMap((locale) => [320, 390, 768, 1440].map((width) => [id, locale, width] as const))))(
    "%s in %s fits a width of %i: nothing past its edge, no word cut in pieces, no picture squeezed",
    async (id, locale, width) => {
      const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
      try {
        const whole = exampleDocument(id, locale);
        const root = whole.manifest.pages[0]!.ordered_root_ids[0]!.value;
        const document = widthViewDocument(whole, whole.manifest.pages[0]!.id.value, root, width)!;
        const boxes = renderer.projectShapes(document, width, 4000).nodes;
        const byId = new Map(document.manifest.pages[0]!.nodes.map((node) => [node.id.value, node]));
        const out: string[] = [];
        for (const box of boxes) {
          const node = byId.get(box.id);
          if (!node || !box.painted) continue;
          if (box.x < -0.5 || box.x + box.width > width + 0.5) out.push(`${node.name}: from ${box.x} to ${box.x + box.width}`);
          if (node.kind === "text") {
            // A narrow character takes two fifths of the font size: a narrower box would cut the longest word.
            const longest = Math.max(...node.text!.characters.split(/\s+/).map((word) => word.length));
            if (box.width < longest * node.text!.font_size * 0.4) out.push(`${node.name}: ${box.width} for a word of ${longest} characters`);
          }
          if (node.kind === "image" && width >= 390) {
            const asset = EXAMPLE_PICTURES[id].find((picture) => picture.sha256 === node.asset_ref)!;
            const stretch = box.width / box.height / (asset.width / asset.height);
            if (stretch < 0.9 || stretch > 1.1) out.push(`${node.name}: stretched ${stretch.toFixed(2)} times`);
          }
        }
        expect(boxes.filter((box) => box.painted).length).toBeGreaterThan(20);
        expect(out).toEqual([]);
      } finally {
        renderer.dispose();
      }
    },
    60_000,
  );

  it.each(examples)("every button of %s draws its own label", async (id) => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const draw = (document: Document) => Buffer.from(renderer.projectShapes(document, 1800, 1100).png).toString("base64");
      const document = instantiateStarterKit(id);
      const before = draw(document);
      const buttons = document.manifest.pages[0]!.nodes.filter((node) => node.kind === "instance");
      expect(buttons.length).toBeGreaterThan(0);
      for (const button of buttons) {
        // The name of the property is in the language of the example.
        const property = document.components.find((component) => component.id.value === button.component_ref?.value)!.properties.find((item) => item.type === "text")!.name;
        const label = button.overrides[property];
        expect(label).toEqual(expect.any(String));
        button.overrides[property] = `X${String(label).slice(1)}`;
        expect(draw(document), String(label)).not.toBe(before);
        button.overrides[property] = label;
      }
    } finally {
      renderer.dispose();
    }
  }, 60_000);

  it("the Forma screen has no text over another text", async () => {
    const report = await audit(instantiateStarterKit("kit-go08-forma"));
    expect(report.issues.filter((issue) => ["TEXT_OVERLAP", "TEXT_CLIPPED", "TEXT_TOO_LONG", "TARGET_TOO_SMALL"].includes(issue.ruleId))).toEqual([]);
  });
});
