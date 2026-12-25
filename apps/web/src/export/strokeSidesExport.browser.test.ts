/**
 * @vitest-environment node
 *
 * V5-F04: a see-through outside stroke of a clipping frame is one layer of its color everywhere in the
 * HTML export, as in the editor. Real headless Chromium; skips when it cannot launch.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type StrokeLayer } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { chromium, type Browser, type Page } from "playwright";
import { decodePng, pixelAt } from "./png.test.util.ts";

let browser: Browser | null = null;
let page: Page | null = null;
let skipReason = "";

beforeAll(async () => {
  try {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 400, height: 300 }, deviceScaleFactor: 1 });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

const node = (id: string, over: Partial<Node>): Node =>
  ({
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 40, y: 40, width: 100, height: 60, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null, text: null, ...over,
  }) as Node;

/** The colors around and just inside the edge of a clipping frame with the stroke. */
async function colors(stroke: Partial<StrokeLayer>) {
  const nodes = [
    node("f", {
      kind: "frame", children: [parseId("c")],
      surface: { strokes: [{ id: "s", visible: true, thickness: 10, align: "outer", cap: "butt", join: "miter", dash: [], color: { r: 255, g: 0, b: 0, a: 128 }, ...stroke }] },
    }),
    node("c", { parent_id: parseId("f"), geometry: { x: 40, y: 20, width: 10, height: 10, rotation: 0 }, paint: { kind: "none" } }),
  ];
  const document = {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "p", nodes, ordered_root_ids: [nodes[0]!.id] }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
  await page!.setContent(exportHtml(document, { format: "html" }).files.find((file) => file.path.endsWith(".html"))!.content);
  const box = (await page!.locator(".lh-f").boundingBox())!;
  const shot = decodePng(new Uint8Array(await page!.screenshot({ omitBackground: true })));
  /** The pixel as it looks on white paper. */
  const at = (x: number, y: number) => {
    const [r, g, b, a] = pixelAt(shot, Math.round(box.x + x), Math.round(box.y + y));
    return [r!, g!, b!].map((value) => Math.round((value * a! + 255 * (255 - a!)) / 255));
  };
  return {
    top: at(50, -5), right: at(105, 30), corner: at(105, -5),
    insideTop: at(70, 5), insideRight: at(95, 30), insideCorner: at(95, 5),
  };
}

const ONCE = [255, 127, 127];
const WHITE = [255, 255, 255];
const near = (actual: number[], expected: number[]) => actual.forEach((value, i) => expect(Math.abs(value - expected[i]!)).toBeLessThanOrEqual(2));

describe("a see-through outside stroke of a clipping frame", () => {
  it("is one layer of color on two neighbouring sides", async (ctx) => {
    if (!page) return ctx.skip(skipReason);
    const seen = await colors({ sides: ["top", "right"] });
    near(seen.insideTop, ONCE);
    near(seen.insideRight, ONCE);
    near(seen.insideCorner, ONCE);
    near(seen.top, WHITE);
  }, 60_000);

  it("is one layer of color all around", async (ctx) => {
    if (!page) return ctx.skip(skipReason);
    const seen = await colors({ dash_fit: "corners" });
    near(seen.top, ONCE);
    near(seen.right, ONCE);
    near(seen.corner, ONCE);
    near(seen.insideTop, WHITE);
  }, 60_000);
});
