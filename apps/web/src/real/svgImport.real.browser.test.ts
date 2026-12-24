/**
 * @vitest-environment node
 *
 * SVG files through "Import" in the built app: the size, the picture on the canvas and what is stored.
 */
import { fromProjectMenu } from "../test/designBarPage.ts";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { canvasOf, close, coloursAt, createBlank, nodesOf, saved, startRealApp, storedWhen, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";

const SHOTS = process.env.LH_SHOTS;
let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

async function inBlank(title: string, use: (page: Page, id: string) => Promise<void>): Promise<void> {
  const context = await app.context();
  const page = await context.newPage();
  try {
    await use(page, await createBlank(page, app.base, title));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${title.toLowerCase().replaceAll(" ", "-")}.png`) });
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

/** Imports one file and returns the text of the dialog before the confirmation and the layers that came. */
async function importSvg(page: Page, id: string, name: string, svg: string): Promise<{ said: string; layers: StoredNode[] }> {
  const known = new Set(nodesOf(await storedWhen(page, id, () => true, "stored")).map((node) => JSON.stringify(node.id)));
  await fromProjectMenu(page, "Import…");
  const drawer = page.getByRole("dialog");
  await drawer.locator('input[type="file"]').setInputFiles({ name, mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
  const confirm = drawer.getByRole("button", { name: "Confirm import" });
  await drawer.locator('[role="status"], [role="alert"]').first().waitFor();
  const said = (await drawer.innerText()).replace(/\s+/g, " ");
  await confirm.click();
  const fresh = (nodes: StoredNode[]) => nodes.filter((node) => !known.has(JSON.stringify(node.id)));
  const document = await storedWhen(page, id, (nodes) => fresh(nodes).length > 0, `${name} is on the page`);
  await saved(page);
  return { said, layers: fresh(nodesOf(document)) };
}

/** A gradient keeps the file a picture; the disc shows whether it stays round. */
const picture = (attributes: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><defs><linearGradient id="g"><stop stop-color="#0000ff"/><stop offset="1" stop-color="#0000ff"/></linearGradient></defs>${body}</svg>`;

describe("import of an SVG file", () => {
  it.each([
    ["width and height", 'width="200" height="100"', [200, 100], '<rect width="200" height="100" fill="#ffee00"/><circle cx="150" cy="50" r="40" fill="url(#g)"/>', [170, 70], 40],
    ["viewBox only, portrait", 'viewBox="0 0 90 180"', [90, 180], '<rect width="90" height="180" fill="#ffee00"/><circle cx="45" cy="100" r="25" fill="url(#g)"/>', [65, 120], 25],
    ["both, the drawing scaled", 'width="300" height="150" viewBox="0 0 20 10"', [300, 150], '<rect width="20" height="10" fill="#ffee00"/><circle cx="10" cy="5" r="4" fill="url(#g)"/>', [170, 95], 60],
  ] as const)("P1-B-18: keeps its proportions: %s", { timeout: 60_000 }, (title, attributes, size, body, [x, y], radius) =>
    inBlank(`Size ${title.replace(/[^a-z ]/gi, "")}`, async (page, id) => {
      const { said, layers } = await importSvg(page, id, "logo.svg", picture(attributes, body));
      expect(layers).toHaveLength(1);
      expect(layers[0]).toMatchObject({ name: "logo", kind: "image", geometry: { width: size[0], height: size[1] } });
      expect(said).toContain(`${size[0]} × ${size[1]}`);
      await canvasOf(page).waitFor();
      // The disc is as wide as it is high: blue just inside its edge, yellow just outside, in both directions.
      const near = radius - 4;
      const far = radius + 4;
      const round: Array<[number, number]> = [[x, y], [x - near, y], [x + near, y], [x, y - near], [x, y + near], [x - far, y], [x, y - far], [x, y + far]];
      // The numbers above are for a picture at 20, 20; it goes to the middle of the view (P1-B-05).
      const { x: left, y: top } = layers[0]!.geometry;
      const points = round.map(([px, py]): [number, number] => [px - 20 + left, py - 20 + top]);
      await until(
        async () => (await coloursAt(page, points)).map((colour) => (close(colour, [0, 0, 255], 12) ? "blue" : close(colour, [255, 238, 0], 12) ? "yellow" : colour.join())),
        (seen) => seen.join() === "blue,blue,blue,blue,blue,yellow,yellow,yellow",
        "a round disc",
      );
    }));

  it("P2-B-16: a simple file becomes editable layers that look like the file; undo takes them back in one step", { timeout: 60_000 }, () =>
    inBlank("Editable drawing", async (page, id) => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 200 150" color="#7c3aed">
        <title>Shapes</title><rect width="200" height="150" fill="#ffffff"/>
        <g id="Badge" transform="translate(8 8)"><rect id="Card" width="50" height="34" rx="8" fill="#ff0000"/><circle cx="66" cy="17" r="14" fill="#0000ff" stroke="#00aa44" stroke-width="4"/></g>
        <g fill="#f59e0b"><ellipse cx="130" cy="25" rx="26" ry="10" transform="rotate(30 130 25)"/><polygon points="165,8 190,8 178,40" fill="rgb(10%, 60%, 50%)"/></g>
        <path d="M10 60h30a12 12 0 0 1 0 24q-15 14-30 0z" fill="currentColor"/>
        <path d="M60 60c10-14 30 30 45 6l0 24" style="fill:#fde68a;stroke:#1e3a8a;stroke-width:3;stroke-linejoin:round"/>
        <polyline points="120,60 140,85 160,60 185,85" fill="none" stroke="#dc2626" stroke-width="6" stroke-linecap="round" stroke-linejoin="bevel"/>
        <line x1="12" y1="110" x2="90" y2="110" stroke="#111827" stroke-width="6" stroke-dasharray="14 8"/>
        <path d="M100 100H120V120H100ZM130 100H150V120H130Z" fill="#0891b2" opacity=".5"/>
        <rect x="160" y="98" width="24" height="24" fill="#16a34a" transform="skewX(10) translate(-20 0)" stroke="none"/>
      </svg>`;
      // An empty page opens at its real size, so the whole drawing is in view.
      await page.getByText("Zoom 100%").waitFor();
      const { said, layers } = await importSvg(page, id, "shapes.svg", svg);
      expect(layers.filter((node) => node.kind === "image")).toEqual([]);
      expect(said).toContain("400 × 300");
      expect(said).toMatch(/editable layers \(shapes: \d+\)/);
      expect(layers[0]).toMatchObject({ name: "shapes", kind: "frame", geometry: { width: 400, height: 300 } });
      const { x: left, y: top } = layers[0]!.geometry;
      expect(layers.map((node) => node.name)).toEqual(expect.arrayContaining(["Badge", "Card"]));

      // The browser's own picture of the file, at every fourth pixel that is not next to an edge.
      const wanted = await page.evaluate(async (text) => {
        const image = new Image();
        image.src = `data:image/svg+xml;base64,${btoa(text)}`;
        await image.decode();
        const canvas = Object.assign(document.createElement("canvas"), { width: 400, height: 300 });
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0, 400, 300);
        const { data } = context.getImageData(0, 0, 400, 300);
        const at = (x: number, y: number) => [...data.slice((y * 400 + x) * 4, (y * 400 + x) * 4 + 3)];
        const out: Array<{ x: number; y: number; colour: number[] }> = [];
        for (let y = 12; y < 288; y += 4) for (let x = 12; x < 388; x += 4) {
          const colour = at(x, y);
          if ([-2, 0, 2].every((dy) => [-2, 0, 2].every((dx) => at(x + dx, y + dy).join() === colour.join()))) out.push({ x, y, colour });
        }
        return out;
      }, svg);
      expect(new Set(wanted.map((point) => point.colour.join())).size).toBeGreaterThanOrEqual(11);
      const wrong = await until(
        async () => {
          const seen = await coloursAt(page, wanted.map((point) => [point.x + left, point.y + top]));
          return wanted.flatMap((point, index) => (close(seen[index]!, point.colour, 6) ? [] : [`${point.x},${point.y}: ${seen[index]} instead of ${point.colour}`]));
        },
        (list) => list.length === 0,
        "the layers look like the file",
      );
      expect(wrong).toEqual([]);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "drawing.png") });

      // One of them is an ordinary layer: it is selected in the tree and gets another width.
      const tree = page.getByRole("tree", { name: "Layers" });
      await tree.getByRole("treeitem", { name: /^shapes,/ }).click();
      for (const name of ["shapes", "Badge"]) {
        const row = tree.getByRole("treeitem", { name: new RegExp(`^${name},`) });
        if ((await row.getAttribute("aria-expanded")) === "false") {
          await row.click();
          await page.keyboard.press("ArrowRight");
        }
      }
      await tree.getByRole("treeitem", { name: /^Card,/ }).click();
      await page.getByLabel("Width", { exact: true }).fill("150");
      await page.getByLabel("Width", { exact: true }).press("Enter");
      await storedWhen(page, id, (nodes) => nodes.some((node) => node.name === "Card" && node.geometry.width === 150), "the card is wider");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => nodes.length === 0, "undo removes the whole drawing");
    }));

  it("P2-B-16: a file with parts the editor cannot draw stays one picture, and the dialog says why", { timeout: 60_000 }, () =>
    inBlank("Complex drawing", async (page, id) => {
      const { said, layers } = await importSvg(page, id, "poster.svg", picture('width="120" height="80"', '<rect width="120" height="80" fill="url(#g)"/>'));
      expect(layers.map((node) => node.kind)).toEqual(["image"]);
      expect(said).toMatch(/one picture that cannot be edited part by part, because it has gradients/);
    }));
});
