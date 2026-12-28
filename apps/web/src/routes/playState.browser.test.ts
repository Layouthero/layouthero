/**
 * @vitest-environment node
 *
 * X.09 in real headless Chromium (production build, loopback only): a variant change drawn by the
 * WASM engine with layout reflow, a dissolve interrupted halfway, and the reduced-motion case.
 * Animations are frozen through CDP (playback rate 0) and positioned by hand, so nothing depends
 * on timing. PROTOTYPE_STATES_DIR=/some/dir keeps the screenshots.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { FORMAT_VERSION, parseId, type Component, type Document, type Node, type PrototypeLink } from "@layouthero/core";
import { makeNode, packFixture } from "../product/go14.browserFixtures";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
/** PROTOTYPE_STATES_DIR keeps the screenshots; otherwise they go to a temp directory. */
const SHOTS = process.env.PROTOTYPE_STATES_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "prototype-states-"));
fs.mkdirSync(SHOTS, { recursive: true });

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "states-dist-"));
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
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

const RED = [220, 38, 38];
const BLUE = [37, 99, 235];
const GREEN = [22, 163, 74];
const GREY = [100, 116, 139];
const paint = (c: number[]) => ({ kind: "solid" as const, r: c[0]!, g: c[1]!, b: c[2]!, a: 255 });
const row = { kind: "row" as const, gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" as const };

function box(id: string, parent: string | null, x: number, y: number, width: number, height: number, color: number[], extra: Partial<Node> = {}): Node {
  return makeNode({
    id: parseId(id), kind: "rect", name: id, parent_id: parent ? parseId(parent) : null,
    geometry: { x, y, width, height, rotation: 0 }, paint: paint(color), ...extra,
  });
}

/** A lamp and a mark in a hugging row; "on" hides the lamp, so everything after it moves left. */
function toggle(): Component {
  return {
    id: parseId("toggle"), name: "Toggle", root_node_id: parseId("t-root"),
    nodes: [
      box("t-root", null, 0, 0, 80, 40, GREY, {
        kind: "frame", layout: row, size_mode: ["hug", "fixed"], paint: { kind: "none" },
        children: [parseId("lamp"), parseId("mark")],
      }),
      box("lamp", "t-root", 0, 0, 40, 40, GREEN),
      box("mark", "t-root", 0, 0, 40, 40, BLUE),
    ],
    overrides_whitelist: [],
    variant_axes: [{ name: "state", values: ["off", "on"], default_value: "off" }],
    variants: [
      { combination: { state: "off" }, properties: {} },
      { combination: { state: "on" }, properties: { "lamp.visible": false } },
    ],
  };
}

const link = (id: string, source: string, target: string, extra: Partial<PrototypeLink> = {}): PrototypeLink => ({
  id: parseId(id), source_node_id: parseId(source), trigger: "click", target_frame_id: parseId(target), ...extra,
});

/**
 * Screen A (red, 300×200): a row at y=100 with the instance and a grey button after it, two yellow
 * buttons, a layer hanging over the right edge and one fully outside. Screen B is blue.
 */
function stateDocument(title: string, withVariantLink: boolean, more = 0): Document {
  const iso = "2026-12-21T09:00:00.000Z";
  const yellow = [250, 204, 21];
  const nodes = [
    box("fa", null, 0, 0, 300, 200, RED, { kind: "frame", name: "Ekran A", children: ["n-flip", "n-go", "n-edge", "n-outside", "bar"].map(parseId) }),
    box("n-flip", "fa", 20, 20, 80, 30, yellow, { name: "Przełącz" }),
    box("n-go", "fa", 120, 20, 80, 30, yellow, { name: "Dalej" }),
    box("n-edge", "fa", 270, 160, 80, 30, yellow, { name: "Na krawędzi" }),
    box("n-outside", "fa", 420, 60, 80, 30, yellow, { name: "Poza ramką" }),
    box("bar", "fa", 20, 100, 200, 40, RED, { kind: "frame", layout: row, children: ["sw", "n-after"].map(parseId) }),
    box("sw", "bar", 0, 0, 80, 40, RED, {
      kind: "instance", name: "Lampka", component_ref: parseId("toggle"), size_mode: ["hug", "fixed"], paint: { kind: "none" },
    }),
    box("n-after", "bar", 0, 0, 40, 40, GREY, { name: "Za lampką" }),
    box("fb", null, 600, 0, 300, 200, BLUE, { kind: "frame", name: "Ekran B" }),
    ...Array.from({ length: more }, (_, i) => box(`m${i}`, "fa", (i * 7) % 290, 160 + ((i * 3) % 36), 6, 4, yellow)),
  ];
  for (let i = 0; i < more; i += 1) nodes[0]!.children.push(parseId(`m${i}`));
  const dissolve = { kind: "dissolve" as const, duration_ms: 1000, easing: "linear" as const };
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-state"), project_id: parseId("proj-state"),
      title, created_at: iso, updated_at: iso,
      pages: [{
        id: parseId("page-1"), name: "Strona 1", nodes, ordered_root_ids: ["fa", "fb"].map(parseId),
        prototype: {
          start_frame_id: parseId("fa"),
          links: [
            ...(withVariantLink
              ? [link("flip", "n-flip", "fa", {
                  action: "set_variant",
                  variant_change: { instance_node_id: parseId("sw"), values: { state: "on" } },
                  transition: dissolve,
                })]
              : []),
            link("go", "n-go", "fb", { transition: dissolve }),
            link("after", "n-after", "fb"),
            link("edge", "n-edge", "fb"),
            link("outside", "n-outside", "fb"),
          ],
        },
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [toggle()],
  };
}

async function openContext(reducedMotion: "reduce" | "no-preference"): Promise<BrowserContext> {
  const context = await browser!.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL", reducedMotion });
  context.setDefaultTimeout(60_000);
  await context.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host === "127.0.0.1" || host === "localhost") return route.continue();
    externalRequests += 1;
    return route.abort();
  });
  return context;
}

async function importProject(page: Page, title: string, withVariantLink: boolean, more = 0): Promise<void> {
  const bytes = await packFixture(stateDocument(title, withVariantLink, more));
  await page.goto(`${base}/projects`);
  await page.getByLabel(/Plik archiwum \.lhproj/i).setInputFiles({ name: "states.lhproj", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
}

async function waitForFrame(page: Page, frameId: string): Promise<void> {
  await page.locator(`[data-testid="play-frame-img"][data-frame-id="${frameId}"]`).waitFor();
}

/** Colours of the rendered frame at CSS-px points of the frame. */
async function pixels(page: Page, points: ReadonlyArray<readonly [number, number]>): Promise<number[][]> {
  return page.getByTestId("play-frame-img").evaluate(async (node, list) => {
    const img = node as HTMLImageElement;
    // The sharp picture may take the place of the first one at any moment; between the two there are no pixels to read.
    for (let i = 0; i < 100; i += 1) {
      await img.decode().catch(() => undefined);
      if (img.complete && img.naturalWidth > 0) break;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const scale = Number(img.dataset.rasterScale);
    return list.map(([x, y]) => [...ctx.getImageData(x * scale, y * scale, 1, 1).data].slice(0, 3));
  }, points);
}

/** Lamp slot, mark slot, the slot after them, and the slot after that in the row at y=120. */
const ROW = [[40, 120], [80, 120], [120, 120]] as const;
const OFF = [GREEN, BLUE, GREY];
const ON = [BLUE, GREY, RED];

function expectColours(actual: number[][], expected: number[][]): void {
  actual.forEach((pixel, index) => {
    for (let channel = 0; channel < 3; channel += 1) {
      expect(Math.abs(pixel[channel]! - expected[index]![channel]!), `${index}: ${pixel}`).toBeLessThanOrEqual(2);
    }
  });
}

const expectRow = async (page: Page, expected: number[][]) => {
  await expect.poll(async () => JSON.stringify(await pixels(page, ROW)), { timeout: 10_000 }).toBe(JSON.stringify(expected));
};

/** Position the dissolve; with playback rate 0 it stays there. Returns how many dissolves run. */
const seek = (page: Page, time: number) =>
  page.evaluate((at) => {
    const running = document.getAnimations().filter((a) => (a.effect as KeyframeEffect).target?.classList.contains("lh-play-ghost"));
    for (const animation of running) animation.currentTime = at;
    return running.length;
  }, time);

const dissolves = (page: Page) =>
  page.evaluate(() => document.getAnimations().filter((a) => (a.effect as KeyframeEffect).target?.classList.contains("lh-play-ghost")).length);
const ghost = (page: Page) => page.getByTestId("play-ghost");
const ghostOpacity = () => (element: Element) => Number(getComputedStyle(element).opacity);
const fading = (page: Page) => expect.poll(() => dissolves(page));

function skipped(ctx: { skip: () => void }): void {
  if (!skipReason) return;
  if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
  ctx.skip();
}

describe("prototype variant changes and transitions in Chromium (X.09)", () => {
  it("interrupts a dissolve halfway and ends in the right state; the variant reflows the row", async (ctx) => {
    skipped(ctx);
    const context = await openContext("no-preference");
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    const shot = (name: string) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    try {
      await importProject(page, "Stany", false);
      // The variant link is made in the inspector, with the 200 ms default.
      await page.getByRole("treeitem", { name: /Przełącz/ }).first().click();
      await page.getByRole("tab", { name: /^Prototyp(e)?$/ }).click();
      await page.getByTestId("prototype-open-form").click();
      await page.getByTestId("prototype-action").selectOption("set_variant");
      await page.getByTestId("prototype-variant-axis-state").selectOption("on");
      await page.getByTestId("prototype-transition").selectOption("dissolve");
      expect(await page.getByTestId("prototype-transition-duration").inputValue()).toBe("200");
      await page.getByTestId("prototype-transition-duration").fill("1000");
      await page.getByTestId("prototype-transition-easing").selectOption("linear");
      await page.getByTestId("prototype-add").click();
      await expect.poll(() => page.getByTestId("prototype-links").innerText()).toContain("wariant Lampka: state = on");
      await shot("inspector");
      const revision = () => page.getByText(/^Wersja \d+$/).innerText();
      const before = await revision();

      await page.getByTestId("open-prototype-preview").click();
      await waitForFrame(page, "fa");
      await expectRow(page, OFF);
      const cdp = await context.newCDPSession(page);
      await cdp.send("Animation.enable");
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });

      const flip = page.getByTestId("play-hotspots").getByRole("button", { name: "Zmień wariant Lampka: state = on (Przełącz)" });
      const afterBox = async () => (await page.getByTestId("play-hotspot-after").boundingBox())!.x;
      const afterOff = await afterBox();
      await flip.click();
      await fading(page).toBe(1);
      expect(await seek(page, 500)).toBe(1);
      expect(await ghost(page).evaluate(ghostOpacity())).toBeCloseTo(0.5, 2);
      // Below the fading copy the screen is at its end state: redrawn, reflowed, hotspots moved.
      expectColours(await pixels(page, ROW), ON);
      expect(await afterBox()).toBeLessThan(afterOff - 20);
      expect(await page.getByTestId("play-live").innerText()).toBe("Zmieniono wariant: Lampka, state = on.");
      expect(await flip.evaluate((element) => element === document.activeElement)).toBe(true);
      await shot("halfway");

      // A new action halfway: the first transition is finished, the next starts from its end state.
      // The picture for the pixels of this screen comes a moment after the first one.
      await page.locator("[data-testid=play-frame-img][data-sharp]").waitFor();
      const endState = await page.getByTestId("play-frame-img").getAttribute("src");
      await page.getByTestId("play-hotspot-go").click();
      await waitForFrame(page, "fb");
      await fading(page).toBe(1);
      expect(await ghost(page).count()).toBe(1);
      expect(await ghost(page).locator("img").getAttribute("src")).toBe(endState);
      expect(await ghost(page).evaluate(ghostOpacity())).toBe(1);
      expectColours(await pixels(page, [[150, 100]]), [BLUE]);
      await seek(page, 500);
      expect(await ghost(page).evaluate(ghostOpacity())).toBeCloseTo(0.5, 2);

      // Back halfway drops the transition and restores the variant of screen A.
      await page.getByTestId("play-back").click();
      expect(await ghost(page).count()).toBe(0);
      await waitForFrame(page, "fa");
      await expectRow(page, ON);
      await page.getByTestId("play-back").click();
      await expectRow(page, OFF);

      // Run one to its end: the copy goes away by itself. Restart clears the values.
      await flip.click();
      await fading(page).toBe(1);
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 100 });
      await ghost(page).waitFor({ state: "detached" });
      await expectRow(page, ON);
      await shot("end");
      await page.getByTestId("play-restart").click();
      await expectRow(page, OFF);

      // Leaving: the document was never written.
      await page.getByTestId("play-end").click();
      await page.waitForURL(/\/design\//);
      await expect.poll(revision).toBe(before);
      expect(problems).toEqual([]);
    } catch (error) {
      await shot("failure").catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
    expect(externalRequests).toBe(0);
  }, 600_000);

  it("on a large screen the dissolve waits for the new state instead of fading over the old one", async (ctx) => {
    skipped(ctx);
    const context = await openContext("no-preference");
    const page = await context.newPage();
    try {
      await page.addInitScript(() => {
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (...args) {
          if (this.classList.contains("lh-play-ghost")) {
            (window as unknown as { under: string | null }).under = document.querySelector("[data-testid=play-frame-img]")!.getAttribute("src");
          }
          return animate.apply(this, args);
        };
      });
      await importProject(page, "Duży ekran", true, 3_000);
      await page.getByTestId("open-prototype-preview").click();
      await waitForFrame(page, "fa");
      await expectRow(page, OFF);
      await page.locator("[data-testid=play-frame-img][data-sharp]").waitFor();
      const old = await page.getByTestId("play-frame-img").getAttribute("src");
      await page.getByTestId("play-hotspot-flip").click();
      const under = await page.waitForFunction(() => (window as unknown as { under?: string }).under);
      expect((await under.jsonValue()) === old, "the dissolve began over the old state").toBe(false);
      await expectRow(page, ON);
    } finally {
      await context.close();
    }
  }, 120_000);

  it("with reduced motion the change is instant and ends in the same state", async (ctx) => {
    skipped(ctx);
    const context = await openContext("reduce");
    const page = await context.newPage();
    try {
      await importProject(page, "Stany bez ruchu", true);
      // Frozen playback before the preview opens: an animation or a transition would be left standing if one
      // were started. A transition of the layout once left the view at height 0, and `main` took the click.
      const cdp = await context.newCDPSession(page);
      await cdp.send("Animation.enable");
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
      await page.getByTestId("open-prototype-preview").click();
      await waitForFrame(page, "fa");
      await expectRow(page, OFF);
      expect(await page.evaluate(() => document.getAnimations().map((a) => (a as CSSTransition).transitionProperty ?? a.id))).toEqual([]);
      await page.getByTestId("play-hotspot-flip").click();
      await expectRow(page, ON);
      expect(await ghost(page).count()).toBe(0);
      expect(await dissolves(page)).toBe(0);
      expect(await page.getByTestId("play-live").innerText()).toBe("Zmieniono wariant: Lampka, state = on.");
      await page.getByTestId("play-hotspot-go").click();
      await waitForFrame(page, "fb");
      expect(await ghost(page).count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 600_000);

  it("a hotspot on a layer outside its frame never scrolls the image sideways", async (ctx) => {
    skipped(ctx);
    const context = await openContext("reduce");
    const page = await context.newPage();
    try {
      await importProject(page, "Poza ramką", true);
      await page.getByTestId("open-prototype-preview").click();
      await waitForFrame(page, "fa");
      const wrap = page.locator(".lh-play-screen > .lh-play-frame-wrap");
      const state = () =>
        wrap.evaluate((element) => ({
          scroll: element.scrollLeft,
          offset: element.querySelector("img")!.getBoundingClientRect().x - element.getBoundingClientRect().x,
        }));
      const edge = page.getByTestId("play-hotspot-edge");
      await edge.focus();
      expect(await state()).toEqual({ scroll: 0, offset: 0 });
      // Only the part inside the frame is a hotspot.
      const hot = (await edge.boundingBox())!;
      const frame = (await wrap.boundingBox())!;
      expect(hot.x + hot.width).toBeLessThanOrEqual(frame.x + frame.width + 0.5);
      // A layer that is not visible at all has no hotspot on the image, only its row in the list.
      expect(await page.getByTestId("play-hotspot-outside").count()).toBe(0);
      await page.getByTestId("play-list-toggle").click();
      await page.getByTestId("play-hotspot-item-outside").focus();
      await wrap.evaluate((element) => element.querySelector<HTMLElement>(".lh-play-hotspot")!.focus());
      expect(await state()).toEqual({ scroll: 0, offset: 0 });
      // The box cannot be scrolled at all, even by script.
      expect(await wrap.evaluate((element) => ((element.scrollLeft = 50), element.scrollLeft))).toBe(0);
    } finally {
      await context.close();
    }
  }, 600_000);
});
