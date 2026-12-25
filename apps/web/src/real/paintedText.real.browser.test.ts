/**
 * @vitest-environment node
 *
 * V5-F04 with V5-F03: a gradient and an outline on the letters of texts whose letters stand outside their box or
 * are laid out in parts: trimmed to the cap height, cut at a number of lines, a list with hanging numbers and
 * paragraphs. The judge is the page the export wrote against the picture of Play, by ink and by color.
 * `V5F04_WRITE=1` keeps the two pictures.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import type { Document, Node, NodeSurface } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { cutOffByNextPage, importFile, pack, startRealApp, unknownSettings, withScreen, type RealApp } from "../test/realApp.ts";
import { endsInEllipsis, exportedPage, inkOf, playPicture, unmatched } from "../test/textWalk.ts";

const OUT = process.env.V5F04_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F04") : null;
const WIDTH = 480;
const HEIGHT = 640;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const colour = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
// Both ends are dark, so the letters count as ink, and far apart, so a wrong place of the gradient shows.
const gradient: NodeSurface = {
  on_content: true,
  fills: [
    {
      id: "g",
      visible: true,
      opacity: 1,
      blend: "normal",
      paint: {
        kind: "gradient",
        gradient: {
          kind: "linear",
          x0: 0,
          y0: 0,
          x1: 1,
          y1: 0,
          stops: [
            { id: "a", offset: 0, color: colour(190, 0, 0) },
            { id: "b", offset: 1, color: colour(0, 0, 190) },
          ],
        },
      },
    },
  ],
};

/** The same from the top down: the tails under a trimmed box keep the color of its foot. */
function downward(): NodeSurface {
  const surface = structuredClone(gradient);
  const paint = surface.fills![0]!.paint as { gradient: { x1: number; y1: number } };
  Object.assign(paint.gradient, { x1: 0, y1: 1 });
  return surface;
}

const LONG = "Ripe pears, quinces and apples go into the press by the quay, and the juice runs all morning";
/** Each layer: its id, the text, what the file says about it and what is drawn on its letters. */
const LAYERS: [string, string, object][] = [
  ["trim", "Typography gqpj", { font_size: 48, line_height: 52, trim: "cap" }],
  ["trimcut", LONG, { font_size: 28, line_height: 32, trim: "cap", line_limit: 1 }],
  ["limit", `${LONG}. ${LONG}`, { line_limit: 2 }],
  [
    "list",
    "Wash the apples\nPeel them with care\nPress",
    { list_items: [0, 1, 2].map((paragraph) => ({ paragraph, kind: "number" })), hanging_bullets: true },
  ],
  ["paras", "A first paragraph.\nA second paragraph, long enough to wrap in this box and to go on to a second line.", { paragraph_spacing: 8 }],
];

function design(): Document {
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const frame = page.nodes.find((node) => node.kind === "frame")!;
  const pattern = page.nodes.find((node) => node.kind === "text")!;
  const nodes = LAYERS.map(([id, characters, fields]) =>
    Object.assign(structuredClone(pattern) as Node, {
      id: { value: id },
      name: id,
      paint: { kind: "solid", r: 20, g: 20, b: 30, a: 255 },
      geometry: { x: 0, y: 0, width: 400, height: 24, rotation: 0 },
      size_mode: ["fill", "hug"],
      semantic_role: null,
      surface: id === "trim" ? downward() : structuredClone(gradient),
      text: { characters, font_id: "inter-regular-4.0", font_size: 16, line_height: 24, ...fields },
    }),
  );
  Object.assign(frame, {
    geometry: { x: 0, y: 0, width: WIDTH, height: HEIGHT, rotation: 0 },
    size_mode: ["fill", "hug"],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    layout: { kind: "column", gap: 32, padding: { top: 40, right: 40, bottom: 40, left: 40 }, align: "start" },
    children: nodes.map((node) => node.id),
  });
  page.nodes = [frame, ...nodes];
  page.ordered_root_ids = [frame.id];
  delete (page as { prototype?: unknown }).prototype;
  return document;
}

/** The mean color of the dark pixels of a part of a picture; null without ink. */
async function meanInk(page: Page, png: Buffer, area: readonly [number, number, number, number]): Promise<number[] | null> {
  return page.evaluate(
    async ([data, [left, top, right, bottom]]) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const { data: bytes } = context.getImageData(left, top, right - left, bottom - top);
      const sum = [0, 0, 0];
      let count = 0;
      for (let i = 0; i < bytes.length; i += 4) {
        if (bytes[i]! + bytes[i + 1]! + bytes[i + 2]! >= 320) continue;
        count += 1;
        for (const channel of [0, 1, 2]) sum[channel]! += bytes[i + channel]!;
      }
      return count < 20 ? null : sum.map((value) => value / count);
    },
    [png.toString("base64"), area] as const,
  );
}

describe("a gradient on the letters of trimmed, limited, listed and paragraph text", () => {
  it("is in the exported page where Play has it, outside the boxes as well", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    try {
      const id = await importFile(page, app.base, await pack(design()));
      expect(await unknownSettings(page)).toBe("");
      const picture = await playPicture(app, page, id);
      // The engine draws the same in every browser, so its picture is kept once.
      if (OUT && app.engine === "chromium") fs.writeFileSync(path.join(OUT, "painted-text-play.png"), picture);
      await exportedPage(app, page, id, { width: WIDTH, height: HEIGHT }, async (site) => {
        const frame = (await site.locator(".lh-document > *").first().boundingBox())!;
        const height = Math.round(frame.height);
        const exported = await site.screenshot({ clip: { x: 0, y: 0, width: WIDTH, height } });
        if (OUT) fs.writeFileSync(path.join(OUT, `painted-text-html-${app.engine}.png`), exported);
        const problems: string[] = [];
        for (const [name] of LAYERS) {
          const box = (await site.locator(`.lh-id-${name}`).boundingBox())!;
          // Half the gap on each side holds the letters that stand outside the box.
          const rows = [Math.max(Math.floor(box.y - frame.y) - 16, 0), Math.min(Math.ceil(box.y - frame.y + box.height) + 16, height)] as const;
          const missing = await unmatched(page, picture, exported, WIDTH, rows);
          const added = await unmatched(page, exported, picture, WIDTH, rows);
          if (missing >= 0.1) problems.push(`${name}: ${(missing * 100).toFixed(1)} % of the ink of Play is missing in the page`);
          if (added >= 0.1) problems.push(`${name}: ${(added * 100).toFixed(1)} % of the ink of the page is not in Play`);
          for (const [part, from, to] of [["left", 0, WIDTH / 3], ["right", (2 * WIDTH) / 3, WIDTH]] as const) {
            const area = [from, rows[0], to, rows[1]] as const;
            const [inPlay, inPage] = [await meanInk(page, picture, area), await meanInk(page, exported, area)];
            if (inPlay && inPage && inPlay.some((value, i) => Math.abs(value - inPage[i]!) > 30)) {
              problems.push(`${name} ${part}: Play ${inPlay.map(Math.round)}, page ${inPage.map(Math.round)}`);
            }
          }
        }
        // What is too small a part of the ink to show in the shares above: the signs of the cut lines and the
        // numbers that hang beside the list.
        const boxOf = async (name: string) => {
          const box = (await site.locator(`.lh-id-${name}`).boundingBox())!;
          return { left: Math.floor(box.x - frame.x), top: Math.floor(box.y - frame.y), bottom: Math.ceil(box.y - frame.y + box.height) };
        };
        const cut = await boxOf("limit");
        for (const [where, shot] of [["Play", picture], ["the page", exported]] as const) {
          const last = [cut.top + 24, cut.bottom + 2] as const;
          if (!(await endsInEllipsis(page, shot, WIDTH, last, "right"))) problems.push(`limit: ${where} does not end in an ellipsis`);
        }
        // The sign of the large headline: the last 22 px of its line as Play draws it.
        const large = await boxOf("trimcut");
        const ink = await inkOf(page, picture);
        let end = 0;
        ink.forEach((dot, i) => {
          if (dot && i >= large.top * WIDTH && i < large.bottom * WIDTH) end = Math.max(end, i % WIDTH);
        });
        const sign = [end - 22, end + 1] as const;
        const line = [large.top, large.bottom + 2] as const;
        const lost = await unmatched(page, picture, exported, WIDTH, line, sign, 10);
        if (lost >= 0.15) problems.push(`trimcut: ${(lost * 100).toFixed(1)} % of the sign is missing in the page`);
        const list = await boxOf("list");
        const rows = [list.top, list.bottom] as const;
        const numbers = [list.left - 32, list.left - 2] as const;
        const missing = await unmatched(page, picture, exported, WIDTH, rows, numbers, 10);
        const added = await unmatched(page, exported, picture, WIDTH, rows, numbers, 0);
        if (missing >= 0.15 || added >= 0.15) problems.push(`list numbers: ${(missing * 100).toFixed(1)} % missing, ${(added * 100).toFixed(1)} % added`);
        expect(problems).toEqual([]);
      });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
