/**
 * @vitest-environment node
 *
 * UX11 browser check (real headless Chromium, production build, loopback only): a button built
 * through the real UI becomes a component with two variants and a shared colour token; the
 * label is overridden locally, an instance is inserted on a second page, the variant is
 * switched, one override is reset, the project is reloaded, and the instance colours are read
 * back from the rendered canvas pixels. Output goes to an OS temp dir, or to
 * docs/production-plan/evidence/UX11/browser with UX11_BROWSER_WRITE=1.
 * Set UX11_DEV_URL to drive an already running dev server instead of building (iteration only).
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
const OUT = process.env.UX11_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/UX11/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "ux11-browser-"));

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
  if (process.env.UX11_DEV_URL) {
    base = process.env.UX11_DEV_URL;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "ux11-dist-"));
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


interface WireNode {
  id: string;
  kind: string;
  name: string;
  variant?: Record<string, string>;
  overrides: Record<string, unknown>;
  component_ref: { value: string } | null;
  geometry: { x: number; y: number; width: number; height: number };
}
interface Wire {
  manifest: { revision: number; pages: Array<{ id: { value: string }; name: string; nodes: WireNode[] }> };
  tokens: Array<{ id: string; name: string; value: { r: number; g: number; b: number } }>;
  components: Array<{
    id: { value: string };
    name: string;
    overrides_whitelist: string[];
    variant_axes?: Array<{ name: string; values: string[] }>;
    variants?: Array<{ combination: Record<string, string>; properties: Record<string, unknown> }>;
    nodes: Array<{ id: string; token_bindings?: { fill?: string } }>;
  }>;
}
interface Probe {
  docRevision: number;
  docWire: string;
}
type Rgb = [number, number, number];

const MARKA = "#2563eb";
const AKCENT = "#16a34a";
const MARKA_2 = "#7c3aed";
const AKCENT_2 = "#dc2626";
const hex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const near = (a: Rgb, b: Rgb) => a.every((v, i) => Math.abs(v - b[i]!) <= 6);
const rgbOf = (h: string): Rgb => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as Rgb;

describe("UX11 browser: button component with variants", () => {
  it("creates a button component, two variants, label override, shared colour, second page, switch variant, reset one override, reload", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 1200 }, locale: "pl-PL" });
    context.setDefaultTimeout(30_000);
    await context.route("**/*", (route) => {
      const host = new URL(route.request().url()).hostname;
      if (host === "127.0.0.1" || host === "localhost") return route.continue();
      externalRequests += 1;
      return route.abort();
    });
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(String(e)));
    try {
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("UX11 przycisk");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();
      fs.mkdirSync(OUT, { recursive: true });
      const shot = (name: string) => page.screenshot({ path: path.join(OUT, `ux11-${name}.png`) });

      const probe = (): Promise<Probe> => canvas.evaluate((el) => (el as unknown as { __lhProbe: () => Probe }).__lhProbe());
      const wire = async (): Promise<Wire> => JSON.parse((await probe()).docWire) as Wire;
      const settle = (ms = 400) => page.waitForTimeout(ms);
      const draw = async (tool: string, x0: number, y0: number, x1: number, y1: number) => {
        await page.getByRole("button", { name: tool, exact: true }).click();
        const box = (await canvas.boundingBox())!;
        await page.mouse.move(box.x + x0, box.y + y0);
        await page.mouse.down();
        await page.mouse.move(box.x + x1, box.y + y1, { steps: 6 });
        await page.mouse.up();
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
      const inspector = page.getByRole("complementary", { name: "Inspektor" });
      const layersPanel = page.getByRole("complementary", { name: "Warstwy" });
      const showLayers = () => layersPanel.getByRole("tab", { name: "Warstwy" }).click();
      const showLibrary = async (tab: string) => {
        await layersPanel.getByRole("tab", { name: "Biblioteka" }).click();
        await layersPanel.getByTestId("library-section").selectOption(tab);
      };
      const lookLayer = async (name: RegExp) => {
        await inspector.getByTestId("instance-look-tree").getByRole("treeitem", { name }).first().click();
      };
      const treeSelect = async (name: RegExp) => {
        await showLayers();
        await page.getByRole("treeitem", { name }).first().click();
      };
      /** A new instance goes to a free place in the view (P1-B-05); the pixels are read at 0,0. */
      const insertAtOrigin = async () => {
        await page.getByTestId("component-library-section").getByRole("button", { name: "Wstaw instancję" }).first().click();
        await settle();
        await setNum("X", 0);
        await setNum("Y", 0);
        await page.getByRole("button", { name: "Dopasuj stronę" }).first().click();
        await settle();
      };
      /** Rendered colour at a world point, read from the canvas pixels. */
      const pixel = async (wx: number, wy: number): Promise<Rgb> => {
        const [cx, cy, z] = (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
        const png = await canvas.screenshot();
        if (process.env.UX11_DEBUG) fs.writeFileSync(path.join(os.tmpdir(), "ux11-canvas.png"), png);
        if (process.env.UX11_DEBUG) console.log("camera", cx, cy, z, "->", Math.round((wx - cx) * z), Math.round((wy - cy) * z));
        return page.evaluate(
          async ({ b64, x, y }) => {
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
            const cv = new OffscreenCanvas(bmp.width, bmp.height);
            const g = cv.getContext("2d")!;
            g.drawImage(bmp, 0, 0);
            const d = g.getImageData(x, y, 1, 1).data;
            return [d[0]!, d[1]!, d[2]!] as Rgb;
          },
          { b64: png.toString("base64"), x: Math.round((wx - cx) * z), y: Math.round((wy - cy) * z) },
        );
      };
      const waitPixel = async (wx: number, wy: number, want: Rgb, label: string) => {
        const deadline = Date.now() + 15_000;
        let got: Rgb = [0, 0, 0];
        while (Date.now() < deadline) {
          // The canvas element is replaced on a page switch or reload; retry until it settles.
          got = await pixel(wx, wy).catch(() => [0, 0, 0] as Rgb);
          if (near(got, want)) return;
          await page.waitForTimeout(150);
        }
        throw new Error(`${label}: pixel ${hex(got)} != ${hex(want)}`);
      };

      // 1. Button: frame + label text, label nested in the frame (layer tree drag).
      await draw("Ramka (F)", 150, 150, 350, 210);
      await rename("Przycisk");
      await setNum("X", 0);
      await setNum("Y", 0);
      await setNum("Szerokość", 160);
      await setNum("Wysokość", 48);
      await draw("Tekst (T)", 120, 236, 280, 262);
      await page.keyboard.type("Kup teraz");
      await page.keyboard.press("Control+Enter");
      await rename("Etykieta");
      await settle();
      const src = (await page.getByRole("treeitem", { name: /^Etykieta,/ }).boundingBox())!;
      const dst = (await page.getByRole("treeitem", { name: /^Przycisk,/ }).boundingBox())!;
      await page.mouse.move(src.x + 60, src.y + src.height / 2);
      await page.mouse.down();
      await page.mouse.move(dst.x + 60, dst.y + dst.height / 2, { steps: 8 });
      await page.mouse.up();
      await settle();

      // 2. Shared colours as tokens (Colors tab).
      const newColour = async (name: string, value: string) => {
        await showLibrary("Kolory");
        await page.getByRole("button", { name: "Nowy token koloru" }).click();
        await page.getByLabel("Nazwa tokenu koloru").fill(name);
        await page.getByLabel("Jasny motyw", { exact: true }).fill(value);
        await page.getByRole("button", { name: "Utwórz kolor" }).click();
        await settle();
      };
      await newColour("Marka", MARKA);
      await newColour("Akcent", AKCENT);
      expect((await wire()).tokens.map((t) => t.name).sort()).toEqual(["Akcent", "Marka"]);

      // 3. Create the component from the selected frame.
      await treeSelect(/^Przycisk,/);
      await showLibrary("Komponenty");
      const section = page.getByTestId("component-library-section");
      await section.getByLabel("Nazwa komponentu").fill("Przycisk CTA");
      await section.getByRole("button", { name: "Utwórz komponent" }).click();
      await settle();
      let w = await wire();
      const comp = w.components[0]!;
      expect(w.components).toHaveLength(1);
      expect(comp.name).toBe("Przycisk CTA");
      const details = page.getByTestId("component-detail-panel");
      expect(await details.innerText()).not.toMatch(/tpl-/);
      const labelKey = comp.overrides_whitelist.find((k) => k.endsWith(".text.characters"))!;
      expect(labelKey).toBeTruthy();

      // 4. Shared colour: root fill = token Marka; second variant coloured by token Akcent.
      await details.locator("summary", { hasText: "Zarządzaj komponentem" }).click();
      await details.locator("summary", { hasText: "Zmień komponent i jego instancje" }).click();
      await details.getByLabel("Kolor z tokenu").selectOption({ label: "Marka" });
      await details.getByRole("button", { name: /Zapisz zmiany/ }).click();
      await details.locator("summary", { hasText: "Dodaj wariant" }).click();
      await details.getByLabel("Nazwa wariantu").fill("Drugorzędny");
      await details.getByLabel("Kolor wariantu — token").selectOption({ label: "Akcent" });
      await details.getByRole("button", { name: "Dodaj wariant" }).click();
      await settle();
      w = await wire();
      const marka = w.tokens.find((t) => t.name === "Marka")!.id;
      const akcent = w.tokens.find((t) => t.name === "Akcent")!.id;
      expect(w.components[0]!.nodes[0]!.token_bindings?.fill).toBe(marka);
      expect(w.components[0]!.variant_axes).toEqual([{ name: "Wariant", values: ["Podstawowy", "Drugorzędny"], default_value: "Podstawowy" }]);
      expect(w.components[0]!.variants!.map((v) => v.combination.Wariant)).toEqual(["Podstawowy", "Drugorzędny"]);
      expect(w.components[0]!.variants![1]!.properties).toEqual({ "token_bindings.fill": { token_id: akcent } });
      await shot("1-component-two-variants");

      // 5. Move the source frame out of the way, insert on page 1, override the label: one commit on blur.
      await treeSelect(/^Przycisk,/);
      await setNum("Y", 200);
      await showLibrary("Komponenty");
      await insertAtOrigin();
      const revBefore = (await probe()).docRevision;
      await lookLayer(/^Etykieta/);
      const field = inspector.getByLabel("Tekst");
      await field.fill("");
      await field.pressSequentially("Zapłać");
      expect((await probe()).docRevision).toBe(revBefore); // typing alone commits nothing
      await field.blur();
      await settle();
      expect((await probe()).docRevision).toBe(revBefore + 1);
      const p1 = (await wire()).manifest.pages[0]!.nodes.find((n) => n.kind === "instance")!;
      expect(p1.overrides[labelKey]).toBe("Zapłać");
      await waitPixel(30, 20, rgbOf(MARKA), "page-1 instance uses Marka");
      await shot("2-page1-instance");

      // 6. Change the shared colour: every instance follows (page 1 now; page 2 checked below).
      await showLibrary("Kolory");
      await page.getByRole("button", { name: /Marka/ }).first().click();
      await page.getByLabel("Jasny motyw", { exact: true }).fill(MARKA_2);
      await page.getByRole("button", { name: "Zapisz kolor" }).click();
      await waitPixel(30, 20, rgbOf(MARKA_2), "page-1 instance follows the changed token");

      // 7. Second page: create it, insert an instance, switch to the second variant, set the label.
      await page.getByRole("button", { name: "Nowa strona" }).click();
      await settle();
      await showLibrary("Komponenty");
      await insertAtOrigin();
      const pagesNow = (await wire()).manifest.pages;
      expect(pagesNow).toHaveLength(2);
      await inspector.getByLabel("Wariant", { exact: true }).selectOption("Drugorzędny");
      await lookLayer(/^Etykieta/);
      const field2 = inspector.getByLabel("Tekst");
      await field2.fill("Dalej");
      await field2.blur();
      await lookLayer(/^Przycisk/);
      await inspector.getByLabel(/^Token koloru/).selectOption({ label: "Marka" });
      await settle();
      let p2 = (await wire()).manifest.pages[1]!.nodes[0]!;
      expect(p2.variant).toEqual({ Wariant: "Drugorzędny" });
      expect(Object.keys(p2.overrides).sort()).toEqual([labelKey, "token_bindings.fill"].sort());
      await waitPixel(30, 20, rgbOf(MARKA_2), "page-2 fill override (Marka) wins over the variant colour");
      await shot("3-page2-override");

      // 8. Reset ONE override: the fill override goes, the label override stays, variant stays.
      const revReset = (await probe()).docRevision;
      await inspector.getByRole("button", { name: "Resetuj token koloru" }).click();
      await settle();
      expect((await probe()).docRevision).toBe(revReset + 1);
      p2 = (await wire()).manifest.pages[1]!.nodes[0]!;
      expect(Object.keys(p2.overrides)).toEqual([labelKey]);
      expect(p2.overrides[labelKey]).toBe("Dalej");
      expect(p2.variant).toEqual({ Wariant: "Drugorzędny" });
      await waitPixel(30, 20, rgbOf(AKCENT), "page-2 shows the second variant colour (Akcent)");

      // 9. Change the second shared colour; the switched variant on page 2 follows.
      await showLibrary("Kolory");
      await page.getByRole("button", { name: /Akcent/ }).first().click();
      await page.getByLabel("Jasny motyw", { exact: true }).fill(AKCENT_2);
      await page.getByRole("button", { name: "Zapisz kolor" }).click();
      await waitPixel(30, 20, rgbOf(AKCENT_2), "page-2 variant follows the changed Akcent token");
      await shot("4-page2-variant-shared-colour");

      // 10. Reload: persisted state and rendered colours are the same.
      await page.waitForFunction(() => /Zapisano lokalnie/.test(document.body.textContent ?? ""));
      const before = await wire();
      await page.reload();
      await canvas.waitFor();
      const after = await wire();
      expect(after.manifest.pages.map((p) => p.nodes.map((n) => [n.name, n.variant ?? null, n.overrides]))).toEqual(
        before.manifest.pages.map((p) => p.nodes.map((n) => [n.name, n.variant ?? null, n.overrides])),
      );
      expect(after.tokens.map((t) => [t.name, hex([t.value.r, t.value.g, t.value.b])]).sort()).toEqual(
        [["Akcent", AKCENT_2], ["Marka", MARKA_2]],
      );
      // After the reload both pages still render the shared colours, and the label override is intact.
      const pageTabs = page.getByRole("group", { name: "Przełączanie stron" }).locator(".lh-page-tab");
      await pageTabs.nth(0).click();
      await waitPixel(30, 20, rgbOf(MARKA_2), "reloaded page 1 instance");
      await pageTabs.nth(1).click();
      await waitPixel(30, 20, rgbOf(AKCENT_2), "reloaded page 2 instance (second variant)");
      await treeSelect(/Instance/);
      await lookLayer(/^Etykieta/);
      await expect.poll(() => inspector.getByLabel("Tekst").inputValue()).toBe("Dalej");
      expect(await inspector.getByLabel("Wariant", { exact: true }).inputValue()).toBe("Drugorzędny");
      await shot("5-after-reload-page2");
      expect(problems).toEqual([]);
      expect(externalRequests).toBe(0);
    } catch (error) {
      await page.screenshot({ path: path.join(os.tmpdir(), "ux11-failure.png") }).catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  }, 600_000);
});
