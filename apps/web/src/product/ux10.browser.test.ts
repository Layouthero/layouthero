/**
 * @vitest-environment node
 *
 * UX10 browser check (real headless Chromium, production build, loopback only): a responsive
 * card built through the real UI (frame, column auto layout, padding, gap, heading, body, button
 * frame; Hug/Fill/Fixed via the inspector), long heading, preview widths 320/390/768/1440, computed
 * geometry read from the engine scene (canvas probe, not pixels), undo, and the M4-01 Review
 * finding for an unbreakable word. Output goes to an OS temp dir, or to
 * docs/production-plan/evidence/UX10/browser with UX10_BROWSER_WRITE=1.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type Page } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const OUT = process.env.UX10_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/UX10/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "ux10-browser-"));

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let base = "";
let distDir = "";
let externalRequests = 0;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    skipReason = "missing lh_adapter.wasm";
    return;
  }
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "ux10-dist-"));
    await build({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      build: { outDir: distDir, emptyOutDir: true },
    });
    server = http.createServer((req, res) => {
      const requested = decodeURIComponent((req.url ?? "/").split("?")[0]!);
      let file = path.join(distDir, requested);
      if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        file = path.join(distDir, "index.html");
      }
      res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
      fs.createReadStream(file).pipe(res);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  } catch (error) {
    skipReason = `production build unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

interface Item {
  name: string;
  level: number;
}

async function tree(page: Page): Promise<Item[]> {
  return page.getByRole("treeitem").evaluateAll((items) =>
    items.map((item) => ({
      name: (item.getAttribute("aria-label") ?? "").split(",")[0]!,
      level: Number(item.getAttribute("aria-level")),
    })),
  );
}

async function waitTree(page: Page, expected: Item[]): Promise<void> {
  const deadline = Date.now() + 20_000;
  let last: Item[] = [];
  while (Date.now() < deadline) {
    last = await tree(page);
    if (JSON.stringify(last) === JSON.stringify(expected)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`tree ${JSON.stringify(last)} != ${JSON.stringify(expected)}`);
}


interface Box { id: string; kind: string; x: number; y: number; width: number; height: number }
interface Probe {
  previewWidth: number;
  layoutContentHash: string | null;
  nodes: Box[] | null;
  diagnostics: Array<{ code: string; nodeId: string | null }>;
  docRevision: number;
  docWire: string;
}
interface Rect { x: number; y: number; width: number; height: number }
type Row = Record<"card" | "title" | "body" | "button", Rect>;

const WIDTHS = [320, 390, 768, 1440] as const;
const PAD = 16;
const GAP = 12;
const EPS = 0.05;
const sha = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

describe("UX10 browser: responsive card", () => {
  it("builds a card, checks computed geometry at 320/390/768/1440, undo and the Review finding", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 1200 }, locale: "pl-PL" });
    context.setDefaultTimeout(30_000);
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
      externalRequests += 1;
      return route.abort();
    });
    const page = await context.newPage();
    try {
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("UX10 karta");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      // UX01: a new blank project opens Design directly.
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const designUrl = page.url();
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();
      fs.mkdirSync(OUT, { recursive: true });

      const probe = (): Promise<Probe> =>
        canvas.evaluate((el) => (el as unknown as { __lhProbe: () => Probe }).__lhProbe());
      const settle = (ms = 400) => page.waitForTimeout(ms);
      const draw = async (tool: string, x0: number, y0: number, x1: number, y1: number) => {
        await page.getByRole("button", { name: tool, exact: true }).click();
        const box = (await canvas.boundingBox())!;
        await page.mouse.move(box.x + x0, box.y + y0);
        await page.mouse.down();
        await page.mouse.move(box.x + x1, box.y + y1, { steps: 6 });
        await page.mouse.up();
      };
      const drawWorld = async (tool: string, x0: number, y0: number, x1: number, y1: number) => {
        const [cx, cy, z] = (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
        await draw(tool, (x0 - cx) * z, (y0 - cy) * z, (x1 - cx) * z, (y1 - cy) * z);
      };
      // The inspector follows the tree selection on the next render; under load an inspector edit made right after
      // the click could still target the previous layer. Wait until the inspector shows the clicked layer's name.
      const select = async (name: RegExp) => {
        const row = page.getByRole("treeitem", { name });
        await row.click();
        const layerName = ((await row.getAttribute("aria-label")) ?? "").split(",")[0]!.trim();
        const nameField = page.getByLabel("Nazwa", { exact: true });
        const deadline = Date.now() + 10_000;
        while ((await nameField.inputValue().catch(() => "")) !== layerName) {
          if (Date.now() > deadline) throw new Error(`inspector did not switch to ${layerName}`);
          await page.waitForTimeout(50);
        }
      };
      const setNum = async (label: string | RegExp, value: number) => {
        const field = page.getByLabel(label, { exact: typeof label === "string" });
        await field.fill(String(value));
        await field.press("Enter");
      };
      const rename = async (to: string) => {
        const field = page.getByLabel("Nazwa", { exact: true });
        await field.fill(to);
        await field.press("Enter");
      };
      const setSize = async (node: RegExp, w: string, h: string) => {
        await select(node);
        await page.getByLabel("Tryb W", { exact: true }).selectOption(w);
        await page.getByLabel("Tryb H", { exact: true }).selectOption(h);
      };
      const setText = async (node: RegExp, text: string) => {
        await select(node);
        const field = page.getByLabel("Treść tekstu");
        await field.fill(text);
        await field.blur();
        await settle();
      };
      /** The editor opens where the text is drawn, so the words are typed at once (P1-B-07). */
      const write = async (y0: number, y1: number, text: string, name: string) => {
        await drawWorld("Tekst (T)", 20, y0, 200, y1);
        await page.keyboard.type(text);
        await page.keyboard.press("Control+Enter");
        await rename(name);
      };
      const ids = async (): Promise<Record<string, string>> => {
        const wire = JSON.parse((await probe()).docWire);
        return Object.fromEntries(wire.manifest.pages[0].nodes.map((n: { name: string; id: string }) => [n.name, n.id]));
      };

      // 1. Card frame at 0,0 with column auto layout, padding 16, gap 12, Fill width.
      await draw("Ramka (F)", 20, 80, 300, 360);
      await rename("Karta");
      await setNum("X", 0);
      await setNum("Y", 0);
      await setNum("Szerokość", 320);
      await setNum("Wysokość", 200);
      await page.getByRole("radio", { name: "Kolumna", exact: true }).check();
      for (const side of ["góra", "prawo", "dół", "lewo"]) await setNum(`Padding ${side}`, PAD);
      await setNum("Odstęp", GAP);

      // 2. Heading, body, button-like frame. What is drawn in the card belongs to it, in its order (P1-B-05).
      await write(20, 50, "Karta produktu", "Tytuł");
      await write(70, 100, "Krótki opis karty, który zawija się w kilku liniach na wąskich ekranach telefonu.", "Opis");
      await drawWorld("Ramka (F)", 20, 150, 200, 190);
      await rename("Przycisk");
      await page.getByRole("treeitem", { name: /^Przycisk,/ }).waitFor();
      expect(await page.getByRole("treeitem").evaluateAll((items) => items.map((i) => `${i.getAttribute("aria-level")}:${(i.getAttribute("aria-label") ?? "").split(",")[0]}`)))
        .toEqual(["1:Karta", "2:Tytuł", "2:Opis", "2:Przycisk"]);

      // 3. Hug/Fill/Fixed through the inspector.
      await setSize(/^Tytuł,/, "fill", "hug");
      await setSize(/^Opis,/, "fill", "hug");
      await setSize(/^Przycisk,/, "fill", "fixed");
      await setNum("Wysokość", 44);
      await setSize(/^Karta,/, "fill", "hug");
      await settle();
      const id = await ids();
      const modes = JSON.parse((await probe()).docWire).manifest.pages[0].nodes.map((n: { name: string; size_mode: string[] }) => `${n.name}:${n.size_mode.join("/")}`);
      expect(modes).toEqual(["Karta:fill/hug", "Tytuł:fill/hug", "Opis:fill/hug", "Przycisk:fill/fixed"]);

      // Computed geometry at one width, read from the engine scene.
      const read = async (w: number): Promise<{ row: Row; probe: Probe }> => {
        const deadline = Date.now() + 15_000;
        for (;;) {
          const p = await probe();
          const find = (name: string) => p.nodes?.find((n) => n.id === id[name]);
          const card = find("Karta");
          if (p.previewWidth === w && card && Math.abs(card.width - w) < EPS) {
            const r = (n: Box | undefined): Rect => ({ x: n!.x, y: n!.y, width: n!.width, height: n!.height });
            return { row: { card: r(card), title: r(find("Tytuł")), body: r(find("Opis")), button: r(find("Przycisk")) }, probe: p };
          }
          if (Date.now() > deadline) throw new Error(`no scene for width ${w}: ${JSON.stringify(p.nodes)} / ${p.previewWidth}`);
          await page.waitForTimeout(100);
        }
      };
      const goWidth = async (w: number) => {
        await page.getByRole("button", { name: w === 1440 ? "Ramki" : String(w), exact: true }).click();
        return read(w);
      };
      const assertCard = (w: number, row: Row, label: string) => {
        const { card, title, body, button } = row;
        const inner = w - 2 * PAD;
        const kids = [title, body, button];
        // Fill children match the parent inner width, once (padding is not subtracted twice).
        expect(card.width, `${label} card width`).toBeCloseTo(w, 1);
        for (const k of kids) {
          expect(k.x, `${label} child x`).toBeCloseTo(PAD, 1);
          expect(k.width, `${label} child width`).toBeCloseTo(inner, 1);
        }
        expect(button.height, `${label} fixed button height`).toBeCloseTo(44, 1);
        // No collision between siblings; stacked with exactly the gap; all inside the card.
        for (let i = 0; i < kids.length - 1; i += 1) {
          const a = kids[i]!;
          const b = kids[i + 1]!;
          expect(b.y, `${label} sibling ${i} gap`).toBeCloseTo(a.y + a.height + GAP, 1);
        }
        expect(title.y).toBeCloseTo(PAD, 1);
        // Hug height: padding + children + gaps + padding.
        expect(card.height, `${label} hug height`).toBeCloseTo(PAD + kids.reduce((s, k) => s + k.height, 0) + 2 * GAP + PAD, 1);
        for (const k of kids) {
          expect(k.x + k.width).toBeLessThanOrEqual(card.x + card.width + EPS);
          expect(k.y + k.height).toBeLessThanOrEqual(card.y + card.height + EPS);
        }
      };
      const sweep = async (label: string, shots: boolean) => {
        const rows: Record<number, Row> = {};
        for (const w of WIDTHS) {
          const { row } = await goWidth(w);
          assertCard(w, row, `${label}@${w}`);
          rows[w] = row;
          if (shots) await canvas.screenshot({ path: path.join(OUT, `ux10-${label}-${w}.png`) });
        }
        return rows;
      };

      // 4. Sweep, and prove preview-only switching leaves the base document untouched.
      const before = await probe();
      const base0 = await sweep("short", true);
      const afterSweep = await probe();
      expect(afterSweep.docRevision).toBe(before.docRevision);
      expect(sha(afterSweep.docWire)).toBe(sha(before.docWire));
      // Keys 1–4 on the canvas switch width the same way while nothing is selected.
      await canvas.focus();
      const nameField = page.getByLabel("Nazwa", { exact: true });
      for (let step = 0; step < 4 && (await nameField.count()) > 0; step += 1) await page.keyboard.press("Escape");
      expect(await nameField.count()).toBe(0);
      await page.keyboard.press("2");
      expect((await read(390)).probe.docRevision).toBe(before.docRevision);
      await page.keyboard.press("4");
      const afterKeys = (await read(1440)).probe;
      expect(sha(afterKeys.docWire)).toBe(sha(before.docWire));
      // With a layer selected the same key sets its opacity, and the width stays.
      await select(/^Karta,/);
      await canvas.focus();
      await page.keyboard.press("2");
      const opacityOfCard = async () => JSON.parse((await probe()).docWire).manifest.pages[0].nodes.find((n: { name: string }) => n.name === "Karta").opacity;
      await expect.poll(opacityOfCard).toBe(0.2);
      expect((await probe()).previewWidth).toBe(1440);
      await page.keyboard.press("ControlOrMeta+z");
      await expect.poll(opacityOfCard).toBeUndefined();
      expect(base0[320]!.body.height).toBeGreaterThan(base0[1440]!.body.height); // body wraps at 320

      // 5. Long heading: wraps, pushes siblings down, still no collision.
      const revBeforeLong = (await probe()).docRevision;
      const wireBeforeLong = JSON.parse((await probe()).docWire).manifest.pages[0].nodes;
      await setText(/^Tytuł,/, "Bardzo długi nagłówek karty produktu który z pewnością zawija się w wielu linijkach na wąskim ekranie telefonu");
      expect((await probe()).docRevision).toBeGreaterThan(revBeforeLong);
      const long = await sweep("long", false);
      expect(long[320]!.title.height).toBeGreaterThan(base0[320]!.title.height * 2);
      expect(long[320]!.card.height).toBeGreaterThan(base0[320]!.card.height);
      expect(long[1440]!.title.height).toBeCloseTo(base0[1440]!.title.height, 1);

      // 6. Undo returns the geometry at every width and the authored nodes.
      await page.getByTitle(process.platform === "darwin" ? "⌘Z" : "Ctrl+Z").click();
      await settle();
      const undone = await sweep("undo", false);
      for (const w of WIDTHS) expect(undone[w]).toEqual(base0[w]);
      const wireAfterUndo = JSON.parse((await probe()).docWire).manifest.pages[0].nodes;
      expect(wireAfterUndo).toEqual(wireBeforeLong);

      // 7. An over-long unbreakable word: the engine breaks it by character, so it grows the
      // heading but never spills out of the 320 card (documented behaviour, not a clip).
      await setText(/^Tytuł,/, "Superdługiesłowobezspacjiktórenamieścisięwekranie320pikseliszerokościIwogóle");
      const word = await sweep("word", false);
      expect(word[320]!.title.height).toBeGreaterThan(base0[320]!.title.height * 2);
      expect(word[320]!.title.width).toBeCloseTo(320 - 2 * PAD, 1);

      // 8. Review on the valid card: no clipped/overlap finding (computed layout, not stale geometry).
      const review = async () => {
        await page.waitForFunction(() => /Zapisano lokalnie/.test(document.body.textContent ?? ""));
        await page.goto(designUrl.replace(/\/design\/.*/, "/review"));
        await page.getByTestId("quality-summary").waitFor();
        const all = await page.getByTestId("finding").evaluateAll((rows) => rows.map((row) => ({ rule: row.getAttribute("data-rule")!, message: row.querySelector(".lh-finding-message")!.textContent! })));
        const findings = all.filter((finding) => /^(TEXT_CLIPPED|TEXT_OVERLAP|OVERFLOW_[A-Z]+)$/.test(finding.rule));
        return findings;
      };
      expect(await review()).toEqual([]);
      await page.goto(designUrl);
      await canvas.waitFor();

      // 9. Deliberately clip: a Fixed 400 px button in the card clips at 320 and 390 only.
      await select(/^Przycisk,/);
      await page.getByLabel("Tryb W", { exact: true }).selectOption("fixed");
      await setNum("Szerokość", 400);
      await settle();
      const clipped = await goWidth(320);
      expect(clipped.row.button.x + clipped.row.button.width).toBeGreaterThan(clipped.row.card.width);
      const findings = await review();
      const clip = findings.filter((f) => f.rule === "TEXT_CLIPPED");
      expect(clip).toHaveLength(1);
      // The finding and its "Show in Design" button name the layer instead of printing its id.
      expect(clip[0]!.message).toContain("Przycisk");
      expect(clip[0]!.message).toContain("320, 390 px");
      expect(clip.some((f) => f.message.includes("Tytuł"))).toBe(false);
      const showLabels = await page.getByRole("button", { name: /^Pokaż w Design: / }).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? ""));
      expect(showLabels.some((label) => label === "Pokaż w Design: Przycisk")).toBe(true);
      fs.writeFileSync(path.join(OUT, "geometry.json"), JSON.stringify({ short: base0, long, undo: undone, word, reviewClip: clip }, null, 2));
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 600_000);
});
