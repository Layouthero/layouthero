/**
 * @vitest-environment node
 *
 * 0.3.0 repairs of the line limit: a text as wide as a clipping frame, right-aligned and centred, keeps its
 * ellipsis inside the box; a list that exactly fills its limit ends without one; a cut list ends with one;
 * the same holds for a text inside an instance. The judge is the pixels of Play and of the exported page,
 * in Chromium, WebKit and Firefox (`LH_ENGINE=webkit|firefox`).
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Component, type Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { cutOffByNextPage, importFile, pack, startRealApp, withScreen, type RealApp } from "../test/realApp.ts";
import { endsInEllipsis, exportedPage, inkOf, playPicture } from "../test/textWalk.ts";

const OUT = process.env.LH_030_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/030-ellipsis") : null;
const W = 440;
const LINE = 28;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const text = (id: string, y: number, characters: string, fields: Record<string, unknown>, inside = "clip", lines = 1) =>
  layer("text", id, [0, y, W, lines * LINE], {
    inside,
    rgb: [20, 20, 30],
    text: { characters, font_id: "inter-regular-4.0", font_size: 20, line_height: LINE, ...fields },
  });

const componentNodes = [
  layer("frame", "tpl-root", [0, 0, W, LINE], { rgb: [255, 255, 255] }),
  text("tpl-text", 0, "The quick brown fox jumps over the lazy dog and then runs through the tall grass near the river bank", { align: "right", line_limit: 1 }, "tpl-root"),
];
for (const node of componentNodes) if (node.parent_id) componentNodes.find((item) => item.id.value === node.parent_id!.value)!.children.push(node.id);
const component: Component = {
  id: parseId("comp-clip"),
  name: "Clip",
  root_node_id: parseId("tpl-root"),
  nodes: componentNodes,
  overrides_whitelist: [],
};

function design() {
  const nodes: Node[] = [
    layer("frame", "clip", [0, 0, W, 360], { rgb: [255, 255, 255] }),
    text("rightcut", 16, "Each bottle carries the name of the tree, the day it was pressed and the name of the one who pressed it", { align: "right", line_limit: 1 }),
    text("centercut", 64, "Pressed in the morning, bottled at noon and kept in the cellar until the first cold days of winter arrive", { align: "center", line_limit: 1 }),
    text("exactlist", 112, "Wash the apples\nPeel them gently\nSlice the fruit", {
      line_limit: 3,
      list_items: [0, 1, 2].map((paragraph) => ({ paragraph, kind: "bullet" })),
    }, "clip", 3),
    text("cutlist", 216, "Wash the apples carefully in cold water before they go into the pan\nPeel them with a small knife, one by one, until the basket by the door is empty\nSlice thinly", {
      line_limit: 2,
      list_items: [0, 1, 2].map((paragraph) => ({ paragraph, kind: "number" })),
    }, "clip", 2),
    layer("instance", "inst", [0, 292, W, LINE], { inside: "clip", component_ref: parseId("comp-clip") }),
  ];
  return documentOf("030-ellipsis", [nodes], [component]);
}

/** Leftmost and rightmost ink of one line of a picture, or null without ink. */
async function sides(page: Page, png: Buffer, top: number): Promise<[number, number] | null> {
  const ink = await inkOf(page, png);
  let [left, right] = [W, -1];
  for (let y = Math.ceil(top); y < Math.floor(top + LINE); y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (!ink[y * W + x]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  return right < 0 ? null : [left, right];
}

function flowDesign() {
  const flowText = (id: string, y: number, characters: string, fields: Record<string, unknown>, lines: number) =>
    layer("text", id, [0, y, W, lines * LINE], {
      inside: "flow",
      size_mode: ["fill", "fixed"],
      rgb: [20, 20, 30],
      text: { characters, font_id: "inter-regular-4.0", font_size: 20, line_height: LINE, ...fields },
    });
  const nodes: Node[] = [
    layer("frame", "flow", [0, 0, W, 360], {
      rgb: [255, 255, 255],
      size_mode: ["fill", "fixed"],
      layout: { kind: "column", gap: 16, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    }),
    flowText("flowexact", 0, "Wash the apples\nPeel them gently\nSlice the fruit", {
      line_limit: 3,
      list_items: [0, 1, 2].map((paragraph) => ({ paragraph, kind: "bullet" })),
    }, 3),
    flowText("flowright", 100, "Each bottle carries the name of the tree, the day it was pressed and the name of the one who pressed it, together with the weight of the fruit that went into it", { align: "right", line_limit: 3 }, 3),
    flowText("flowjust", 200, "Thrown on the wheel in small batches and fired in our own kiln, so no two are quite alike and each of them keeps the marks of the hand that made it, and of the day", { justify: true, line_limit: 3 }, 3),
  ];
  return documentOf("030-ellipsis-flow", [nodes]);
}

/** One text is cut in a narrow column and whole on a phone, the other is cut in the design and whole in a wide window. */
function phoneDesign() {
  const document = documentOf("030-ellipsis-phone", [[
    layer("frame", "desk", [0, 0, 800, 300], { rgb: [255, 255, 255], layout: { kind: "column", gap: 36, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }),
    {
      ...layer("text", "column", [0, 0, 200, 3 * LINE], {
        inside: "desk",
        rgb: [20, 20, 30],
        size_mode: ["fixed", "hug"],
        text: { characters: "Pressed in the morning, bottled at noon and sold by the evening", font_id: "inter-regular-4.0", font_size: 20, line_height: LINE, align: "right", line_limit: 3 },
      }),
      width_overrides: [{ range_ids: [parseId("phone")], set: { size: { width: 350 } } }],
    },
    layer("text", "grows", [0, 120, 800, 3 * LINE], {
      inside: "desk",
      rgb: [20, 20, 30],
      size_mode: ["fill", "hug"],
      text: { characters: "Each bottle carries the name of the tree, the day it was pressed and the name of the one who pressed it. The oldest tree stands behind the house, and nobody knows who planted it or when. Its fruit is small and bitter, and the oil of it is the best we make in a good year", font_id: "inter-regular-4.0", font_size: 20, line_height: LINE, align: "center", line_limit: 3 },
    }),
  ]]);
  document.manifest.breakpoints = [
    { id: parseId("phone"), name: "Phone", min_width: 0, max_width: 500 },
    { id: parseId("wide"), name: "Wide", min_width: 500, max_width: null },
  ];
  return document;
}

interface Cut {
  id: string;
  x: number;
  y: number;
  width: number;
  /** Lines that are drawn, by the top of each. */
  rows: number[];
  /** The rows whose letters reach both edges. */
  full: number[];
}

/** Lists at widths where a whole word fits in the last line and the sign after it does not, and justified texts. */
function edgesDesign(): { document: ReturnType<typeof documentOf>; cuts: Cut[] } {
  const cuts: Cut[] = [];
  const nodes: Node[] = [layer("frame", "sheet", [0, 0, 1000, 930], { rgb: [255, 255, 255] })];
  /** Many widths, as many lines: each is a layer of its own. */
  const put = (id: string, x: number, y: number, width: number, characters: string, limit: number, fields: Record<string, unknown>, rows: number[], full: number[] = []) => {
    nodes.push(layer("text", id, [x, y, width, (rows.at(-1) ?? 0) + LINE], { inside: "sheet", rgb: [20, 20, 30], text: { characters, font_id: "inter-regular-4.0", font_size: 20, line_height: LINE, line_limit: limit, ...fields } }));
    cuts.push({ id, x, y, width, rows: rows.map((row) => y + row), full: full.map((row) => y + row) });
  };
  const bullets = (count: number, from = 0) => ({ list_items: Array.from({ length: count }, (_, at) => ({ paragraph: from + at, kind: "bullet" })) });
  const vases = "One bowl\nTwo mugs\nThree vases from the kiln\nFour";
  const lines = [0, LINE, 2 * LINE];
  [152, 198, 205].forEach((width, at) => put(`list${width}`, 20 + at * 260, 10, width, vases, 3, bullets(4), lines));
  [235, 242, 272].forEach((width, at) => put(`list${width}`, 20 + at * 320, 110, width, vases, 3, bullets(4), lines));
  // Space between the items, and a paragraph before the list.
  put("spaced", 20, 210, 198, vases, 3, { ...bullets(4), list_spacing: 12 }, [0, LINE + 12, 2 * (LINE + 12)]);
  put("mixed", 280, 210, 198, vases, 3, { ...bullets(3, 1), paragraph_spacing: 9, list_spacing: 9 }, [0, LINE + 9, 2 * (LINE + 9)]);
  put("blocks", 540, 210, 180, "One bowl\nThree vases from\nFour", 2, { paragraph_spacing: 14 }, [0, LINE + 14]);
  const words = "Thrown on the wheel in small batches and fired in our own kiln, so no two are quite alike and each of them keeps the marks of the hand that made it.";
  [200, 260, 330].forEach((width, at) => put(`just${width}`, 20 + at * 300, 340, width, words, 3, { justify: true }, lines, lines.slice(0, 2)));
  // The last drawn line ends its paragraph: it is not justified, the one before it is.
  put("ends", 20, 450, 250, "Fired in our own kiln and glazed\nNo two are quite alike", 2, { justify: true }, [0, LINE], [0]);
  put("second", 340, 450, 250, "One bowl\nThrown on the wheel in small batches and fired in our own kiln, so no two are alike", 3, { justify: true, paragraph_spacing: 10 }, [0, LINE + 10, 2 * LINE + 10], [LINE + 10]);
  // Chromium aligns such a line as if it had no sign.
  [152, 198, 272].forEach((width, at) => put(`right${width}`, 40 + at * 320, 560, width, vases, 3, { ...bullets(4), align: "right" }, lines));
  [152, 198, 272].forEach((width, at) => put(`centre${width}`, 40 + at * 320, 660, width, vases, 3, { ...bullets(4), align: "center" }, lines));
  put("rightblocks", 40, 760, 180, "One bowl\nThree vases from\nFour", 2, { paragraph_spacing: 14, align: "right" }, [0, LINE + 14]);
  // Many lines of a height that is no whole number: the sign stands on the last one.
  nodes.push(layer("text", "tall", [360, 760, 260, 10 * 15.7], { inside: "sheet", rgb: [20, 20, 30], text: { characters: `${words} ${words} ${words}`, font_id: "inter-regular-4.0", font_size: 13, line_height: 15.7, line_limit: 10, justify: true } }));
  put("hebrewplain", 700, 760, 230, "כל הכלים נעשו על האובניים בסדרות קטנות ונשרפו בתנור שלנו ולכן אין שניים שהם אותו הדבר ממש", 2, { align: "left" }, [0, LINE]);
  // Lines that run from the right end at the left.
  put("hebrew", 780, 210, 190, "קערה אחת\nשני ספלים\nשלושה אגרטלים מן התנור\nארבע", 3, bullets(4), lines);
  put("hebrewjust", 660, 450, 250, "כל הכלים נעשו על האובניים בסדרות קטנות ונשרפו בתנור שלנו ולכן אין שניים שהם אותו הדבר ממש", 2, { justify: true }, [0, LINE], [0]);
  return { document: documentOf("030-ellipsis-edges", [nodes]), cuts };
}

/** The height and the top of the clamped box of one text, in the exported page. */
const boxOf = (site: Page, selector: string) =>
  site.evaluate((sel) => {
    const box = document.querySelector(sel)?.getBoundingClientRect();
    return box ? { height: box.height, top: box.top } : null;
  }, selector);

describe("the line limit of a text on an exported page", () => {
  it("keeps the sign inside a clipping frame, and writes none where nothing is cut", { timeout: 400_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    try {
      const id = await importFile(page, app.base, await pack(design()));
      const picture = await playPicture(app, page, id);
      if (OUT) fs.writeFileSync(path.join(OUT, `${app.engine}-play.png`), picture);

      await exportedPage(app, page, id, { width: W, height: 360 }, async (site, html) => {
        const exported = await site.screenshot({ clip: { x: 0, y: 0, width: W, height: 360 } });
        if (OUT) fs.writeFileSync(path.join(OUT, `${app.engine}-export.png`), exported);
        expect(errors).toEqual([]);

        // The text that exactly fills its limit has no clamp, so no browser writes a sign for nothing.
        expect(await site.locator(".lh-id-exactlist .lh-exactlist__c").count()).toBe(0);
        expect(await site.locator(".lh-id-cutlist .lh-cutlist__c").count()).toBe(1);
        expect(html).not.toContain("lh-exactlist__c");

        // Cut texts end in a sign in Play and in the page; the exact list ends in none in either.
        for (const [name, top, sign] of [
          ["rightcut", 16, true],
          ["centercut", 64, true],
          ["exactlist", 112 + 2 * LINE, false],
          ["cutlist", 216 + LINE, true],
          ["instance", 292, true],
        ] as const) {
          const rows = [top, top + LINE] as const;
          expect(await endsInEllipsis(page, picture, W, rows, "right"), `${name}: Play`).toBe(sign);
          expect(await endsInEllipsis(page, exported, W, rows, "right"), `${name}: the page`).toBe(sign);
        }

        // A right-aligned sign stays inside the frame: its ink ends within one sign of the edge.
        const right = await sides(page, exported, 16);
        expect(right, "right-aligned sign").not.toBeNull();
        expect(right![1]).toBeLessThanOrEqual(W);
        expect(right![1]).toBeGreaterThanOrEqual(W - 28);
        // A centred sign stays centred: the unit of text and sign stands within one sign of the middle.
        const centre = await sides(page, exported, 64);
        expect(centre, "centred sign").not.toBeNull();
        expect(Math.abs(centre![0] + centre![1] - W)).toBeLessThanOrEqual(28);
      });
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("keeps a filling list and a filling cut text right at the design width, at 360 px and at 900 px", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    try {
      const id = await importFile(page, app.base, await pack(flowDesign()));
      // At the design width the engine cuts the right-aligned text and not the list: the list keeps its
      // clamp (its width fills the frame) but WebKit is told to hide the sign it would write for nothing.
      await exportedPage(app, page, id, { width: W, height: 360 }, async (site, html) => {
        expect(errors).toEqual([]);
        expect(await site.locator(".lh-id-flowexact .lh-flowexact__c").count()).toBe(1);
        expect(html).toMatch(/@supports \(font: -apple-system-body\) \{[^}]*fill-color: transparent;/s);
        expect(await boxOf(site, ".lh-id-flowexact .lh-flowexact__c")).toEqual({ height: 3 * LINE, top: 0 });
        expect(await boxOf(site, ".lh-id-flowright .lh-flowright__c")).toEqual({ height: 3 * LINE, top: 100 });
        const shot = await site.screenshot({ clip: { x: 0, y: 0, width: W, height: 360 } });
        expect(await endsInEllipsis(page, shot, W, [56, 56 + LINE], "right"), "exact list at the design width").toBe(false);
        expect(await endsInEllipsis(page, shot, W, [156, 156 + LINE], "right"), "cut text at the design width").toBe(true);
        const right = await sides(page, shot, 156);
        expect(right, "right-aligned sign at the design width").not.toBeNull();
        expect(right![1]).toBeLessThanOrEqual(W);
      });
      // Narrower: the list still fills its limit exactly and the cut text still cuts.
      await exportedPage(app, page, id, { width: 360, height: 360 }, async (site) => {
        expect(await boxOf(site, ".lh-id-flowexact .lh-flowexact__c")).toEqual({ height: 3 * LINE, top: 0 });
        expect(await boxOf(site, ".lh-id-flowright .lh-flowright__c")).toEqual({ height: 3 * LINE, top: 100 });
        const shot = await site.screenshot({ clip: { x: 0, y: 0, width: 360, height: 360 } });
        expect(await endsInEllipsis(page, shot, 360, [56, 56 + LINE], "right"), "exact list at 360 px").toBe(false);
        expect(await endsInEllipsis(page, shot, 360, [156, 156 + LINE], "right"), "cut text at 360 px").toBe(true);
      });
      // Justified lines reach the edge in every window, and the last one ends with the sign.
      for (const width of [320, 360, 390, W]) {
        await exportedPage(app, page, id, { width, height: 360 }, async (site) => {
          const shot = await site.screenshot({ clip: { x: 0, y: 200, width, height: 3 * LINE } });
          const ink = await inkOf(page, shot);
          for (const line of [0, 1]) {
            let right = -1;
            for (let y = line * LINE; y < (line + 1) * LINE; y += 1) for (let x = 0; x < width; x += 1) if (ink[y * width + x]) right = Math.max(right, x);
            expect(right, `line ${line + 1} of the justified text at ${width}`).toBeGreaterThan(width - 6);
          }
          expect(await endsInEllipsis(page, shot, width, [2 * LINE, 3 * LINE], "right"), `the sign of the justified text at ${width}`).toBe(true);
        });
      }
      // A wider window: the page keeps the width of its design, so nothing changes.
      await exportedPage(app, page, id, { width: 900, height: 360 }, async (site) => {
        expect(await boxOf(site, ".lh-id-flowexact .lh-flowexact__c")).toEqual({ height: 3 * LINE, top: 0 });
        expect(await boxOf(site, ".lh-id-flowright .lh-flowright__c")).toEqual({ height: 3 * LINE, top: 100 });
      });
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("follows the window: the sign stays inside where a text is cut, and no text is higher where it is whole", { timeout: 400_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      const id = await importFile(page, app.base, await pack(phoneDesign()));
      const read = (width: number, column: number, grows: number) =>
        exportedPage(app, page, id, { width, height: 300 }, async (site) => {
          expect((await boxOf(site, ".lh-id-column .lh-column__c"))?.height, `the column at ${width}`).toBe(column * LINE);
          expect((await boxOf(site, ".lh-id-grows .lh-grows__c"))?.height, `the wide text at ${width}`).toBe(grows * LINE);
          return site.screenshot({ clip: { x: 0, y: 0, width: W, height: 300 } });
        }, /^Download .*web-by-width\.zip$/);
      const design = await read(800, 3, 3);
      const right = await sides(page, design, 2 * LINE);
      expect(right, "the last line of the column").not.toBeNull();
      expect(right![1], "the sign stands inside the column").toBeLessThanOrEqual(200);
      await read(390, 2, 3);
      await read(1440, 3, 2);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("keeps the sign of a cut list inside its box at every width, and justifies the lines of a cut text", { timeout: 400_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const { document, cuts } = edgesDesign();
    try {
      const id = await importFile(page, app.base, await pack(document));
      const picture = await playPicture(app, page, id);
      if (OUT) fs.writeFileSync(path.join(OUT, `${app.engine}-edges-play.png`), picture);
      await exportedPage(app, page, id, { width: 1000, height: 930 }, async (site) => {
        if (OUT) fs.writeFileSync(path.join(OUT, `${app.engine}-edges-export.png`), await site.screenshot());
        const wrong: string[] = [];
        for (const cut of cuts.filter((item) => item.id.startsWith("hebrew"))) {
          const shot = await site.screenshot({ clip: { x: cut.x - 40, y: cut.y, width: cut.width + 40, height: cut.rows.at(-1)! - cut.y + LINE } });
          const ink = await inkOf(page, shot);
          const last = cut.rows.at(-1)! - cut.y;
          for (const row of cut.rows) {
            let left = Number.POSITIVE_INFINITY;
            for (let y = row - cut.y; y < row - cut.y + LINE; y += 1) for (let x = 0; x < cut.width + 40; x += 1) if (ink[y * (cut.width + 40) + x]) left = Math.min(left, x - 40);
            if (left < 0 || left > cut.width) wrong.push(`${cut.id}: the line at ${row - cut.y} ends at ${left}`);
            if (cut.full.includes(row) && left > 5) wrong.push(`${cut.id}: the line at ${row - cut.y} is not justified, it ends at ${left}`);
          }
          if (!(await endsInEllipsis(page, shot, cut.width + 40, [last, last + LINE], "left"))) wrong.push(`${cut.id}: no sign`);
        }
        for (const cut of cuts.filter((item) => !item.id.startsWith("hebrew"))) {
          const room = cut.width + 40;
          const shot = await site.screenshot({ clip: { x: cut.x, y: cut.y, width: room, height: cut.rows.at(-1)! - cut.y + LINE } });
          const ink = await inkOf(page, shot);
          const reach = (row: number) => {
            let right = -1;
            for (let y = row - cut.y + 1; y < row - cut.y + LINE - 1; y += 1) for (let x = 0; x < room; x += 1) if (ink[y * room + x]) right = Math.max(right, x);
            return right;
          };
          for (const row of cut.rows) if (reach(row) < 0 || reach(row) > cut.width) wrong.push(`${cut.id}: the line at ${row - cut.y} ends at ${reach(row)} of ${cut.width}`);
          for (const row of cut.full) if (reach(row) < cut.width - 5) wrong.push(`${cut.id}: the line at ${row - cut.y} is not justified, it ends at ${reach(row)} of ${cut.width}`);
          const last = cut.rows.at(-1)! - cut.y;
          if (!(await endsInEllipsis(page, shot, room, [last, last + LINE], "right"))) wrong.push(`${cut.id}: no sign`);
        }
        expect(wrong).toEqual([]);
      });
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
