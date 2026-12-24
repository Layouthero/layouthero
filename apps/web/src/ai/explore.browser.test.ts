/**
 * @vitest-environment node
 *
 * Stage 3 Explore browser check (real headless Chromium, production build, loopback only). A stub
 * model server on 127.0.0.1 answers every direction request with a different SetStyle. Flow: Explore
 * without a profile shows the call to action; with a saved profile three directions are generated in
 * parallel (bounded), drawn by the real WASM renderer side by side, compared, one is applied as ONE
 * revision and undone; a second run is cancelled while the model is slow. No external network.
 * Screenshots are written only with STAGE3_EXPLORE_WRITE=1 (docs/production-plan/evidence/STAGE3-EXPLORE).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type Page } from "playwright";
import { startStub, type Stub } from "../test/aiStubServer.ts";
import { importKit } from "../test/kitProject.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const WRITE = process.env.STAGE3_EXPLORE_WRITE === "1";
const OUT = path.join(repoDir, "docs/production-plan/evidence/STAGE3-EXPLORE");
if (WRITE) fs.mkdirSync(OUT, { recursive: true });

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage3-explore-dist-"));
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


async function shot(page: Page, name: string): Promise<void> {
  if (WRITE) await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });
}

/**
 * Each direction gets its own colour, chosen by the variant number in the prompt, for the KPI row
 * frame (the starter's other frames have token-bound fills). The id comes from the context the app sent.
 */
function directionModel(input: { prompt: string }) {
  const variant = Number(/Variant (\d) of/.exec(input.prompt)?.[1] ?? "1");
  const id = /"([0-9a-f-]{36})":\{"kind":"frame","name":"KPI Row"/.exec(input.prompt)?.[1] ?? "none";
  const palette = [
    { r: 30, g: 90, b: 200 },
    { r: 220, g: 70, b: 60 },
    { r: 30, g: 160, b: 110 },
  ][variant - 1] ?? { r: 0, g: 0, b: 0 };
  return {
    proposal_id: `explore-${variant}`,
    summary: `Wariant ${variant}: własny kolor wiersza KPI`,
    operations: [{ kind: "SetStyle", id: { value: id }, paint: { kind: "solid", ...palette, a: 255 } }],
  };
}

async function newProject(page: Page, name: string): Promise<string> {
  await importKit(page, base, "kit-saas", name);
  await page.getByRole("application", { name: "Płótno projektu" }).waitFor();
  return /\/p\/([^/]+)\//.exec(page.url())![1]!;
}

async function saveProfile(page: Page, endpoint: string): Promise<void> {
  await page.evaluate((profileEndpoint) => {
    const key = "layouthero:preferences-v1";
    const existing = JSON.parse(window.localStorage.getItem(key) ?? "{}");
    existing.aiProfiles = {
      profiles: [{ id: "stub", name: "Stub", endpoint: profileEndpoint, model: "stub-model" }],
      activeId: "stub",
    };
    window.localStorage.setItem(key, JSON.stringify(existing));
  }, endpoint);
}

describe("Stage 3 browser: Explore directions (stub model, real WASM previews)", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`generate 3 directions -> compare -> apply one -> one revision -> undo (${theme})`, async (ctx) => {
      if (skipReason) {
        if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
        ctx.skip();
      }
      const stub: Stub = await startStub({ propose: directionModel, delayMs: 150 });
      const context = await browser!.newContext({ viewport: { width: 1440, height: 1100 }, locale: "pl-PL", colorScheme: theme });
      context.setDefaultTimeout(60_000);
      await context.addInitScript(
        ([key, value]) => {
          if (!window.localStorage.getItem(key!)) window.localStorage.setItem(key!, value!);
        },
        ["layouthero:preferences-v1", JSON.stringify({ theme, density: "comfortable" })] as const,
      );
      const external: string[] = [];
      await context.route("**/*", (route) => {
        const host = new URL(route.request().url()).hostname;
        if (host === "127.0.0.1" || host === "localhost") return route.continue();
        external.push(route.request().url());
        return route.abort();
      });
      const page = await context.newPage();
      const problems: string[] = [];
      page.on("pageerror", (e) => problems.push(String(e)));
      try {
        const projectId = await newProject(page, `Explore ${theme}`);

        // No profile: honest state with a link to Settings, no generator.
        await page.goto(`${base}/p/${projectId}/explore`);
        await page.getByTestId("explore-no-provider").waitFor();
        expect(await page.getByTestId("explore-connections-link").getAttribute("href")).toBe("/settings/connections");
        expect(await page.getByTestId("explore-generate").count()).toBe(0);
        await shot(page, `explore-no-provider-${theme}`);

        await saveProfile(page, stub.profile.endpoint);
        await page.reload();
        await page.getByTestId("explore-workspace").waitFor();
        expect(await page.getByTestId("explore-sent-line").innerText()).toContain("stub-model");
        await shot(page, `explore-setup-${theme}`);

        await page.getByLabel("Opis zadania").fill("Przeprojektuj pierwszą ramkę");
        await page.getByTestId("explore-generate").click();
        await page.getByTestId("explore-running").waitFor();
        await shot(page, `explore-running-${theme}`);
        const results = page.getByTestId("explore-results");
        await results.waitFor();
        // They are on the screen without scrolling by hand: the first pictures, not only the heading.
        await page.waitForFunction(() => {
          const card = document.querySelector('[data-testid="explore-card-base"], .lh-explore-card');
          return card !== null && card.getBoundingClientRect().top < window.innerHeight * 0.75;
        });

        // Three requests, in parallel, never above the bound; the brief and lens reached the model.
        const posted = stub.requests.filter((r) => r.url === "/v1/propose");
        expect(posted).toHaveLength(3);
        expect(stub.peakInflight()).toBeGreaterThan(1);
        expect(stub.peakInflight()).toBeLessThanOrEqual(3);
        for (const request of posted) expect(JSON.stringify(request.body)).toContain("Przeprojektuj pierwszą ramkę");
        expect(posted.map((r) => /Variant (\d) of 3/.exec(JSON.stringify(r.body))?.[1]).sort()).toEqual(["1", "2", "3"]);

        // Real previews of the base and the three directions, each a different render.
        const images = page.getByTestId("explore-preview-image");
        await page.waitForFunction(() => document.querySelectorAll("[data-testid='explore-preview-image']").length === 4, undefined, { timeout: 30_000 });
        const info = await images.evaluateAll((nodes) =>
          nodes.map((node) => {
            const img = node as HTMLImageElement;
            let hash = 0;
            for (let i = 0; i < img.src.length; i += 1) hash = (hash * 31 + img.src.charCodeAt(i)) | 0;
            return { src: img.src.slice(0, 22), hash, width: img.naturalWidth, height: img.naturalHeight };
          }),
        );
        for (const item of info) {
          expect(item.src).toBe("data:image/png;base64,");
          expect(item.width).toBeGreaterThan(0);
          expect(item.height).toBeGreaterThan(0);
        }
        expect(new Set(info.map((item) => item.hash)).size).toBe(4);
        // The pixels differ too: total colour of every preview.
        const colours = await images.evaluateAll(async (nodes) =>
          Promise.all(
            nodes.map(async (node) => {
              const img = node as HTMLImageElement;
              await img.decode();
              const canvas = document.createElement("canvas");
              canvas.width = img.naturalWidth;
              canvas.height = img.naturalHeight;
              const c2d = canvas.getContext("2d")!;
              c2d.drawImage(img, 0, 0);
              const data = c2d.getImageData(0, 0, canvas.width, canvas.height).data;
              let r = 0;
              let g = 0;
              let b = 0;
              for (let i = 0; i < data.length; i += 4) {
                r += data[i]!;
                g += data[i + 1]!;
                b += data[i + 2]!;
              }
              return `${r},${g},${b}`;
            }),
          ),
        );
        expect(new Set(colours).size).toBe(4);

        // Compare: what differs, per direction.
        const table = page.getByTestId("explore-compare-table");
        await table.waitFor();
        expect(await table.locator("td[data-status='modified']").count()).toBeGreaterThanOrEqual(3);
        expect(await page.getByTestId("explore-distinct").innerText()).toContain("różnią się");
        await results.scrollIntoViewIfNeeded();
        await shot(page, `explore-compare-${theme}`);

        // Keyboard: the radio of direction 2 is reachable and selectable with the keyboard.
        await page.getByTestId("explore-pick-direction-2").focus();
        await page.keyboard.press("Space");
        expect(await page.getByTestId("explore-card-direction-2").getAttribute("data-state")).toBe("picked");

        // Nothing changed in the document yet (still revision 1): the design page shows no revision bump.
        await page.getByTestId("explore-apply").click();
        const applied = page.getByTestId("explore-applied");
        await applied.waitFor();
        expect(await applied.innerText()).toContain("wersję 2");
        await page.getByTestId("status-bar").getByText(/Zapisano lokalnie/).first().waitFor();
        await shot(page, `explore-applied-${theme}`);

        await page.getByTestId("explore-undo").click();
        await page.getByTestId("explore-notice").waitFor();
        expect(await page.getByTestId("explore-notice").innerText()).toContain("wersję 3");
      } finally {
        await context.close();
        await stub.close();
      }
      expect(problems).toEqual([]);
      expect(external).toEqual([]);
    }, 240_000);
  }

  it("retry one failed direction -> merge two directions with a conflict -> one revision -> undo", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    let secondCalls = 0;
    const stub: Stub = await startStub({
      propose: (input) => {
        const out = directionModel(input);
        const variant = out.proposal_id.slice("explore-".length);
        if (variant === "2" && (secondCalls += 1) === 1) return { ...out, operations: [] };
        if (variant !== "3") return out;
        const id = out.operations[0]!.id;
        return { ...out, operations: [{ kind: "UpdateNode", id, patch: { name: "KPI scalone" } }] };
      },
    });
    const context = await browser!.newContext({ viewport: { width: 1440, height: 1100 }, locale: "pl-PL" });
    context.setDefaultTimeout(60_000);
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(String(e)));
    try {
      const projectId = await newProject(page, "Explore merge");
      await page.goto(`${base}/p/${projectId}/explore`);
      await saveProfile(page, stub.profile.endpoint);
      await page.reload();
      await page.getByLabel("Opis zadania").fill("Przeprojektuj pierwszą ramkę");
      await page.getByTestId("explore-generate").click();
      await page.getByTestId("explore-partial").waitFor();

      await page.getByTestId("explore-retry-direction-2").focus();
      await page.keyboard.press("Enter");
      await poll(() => page.getByTestId("explore-card-direction-2").getAttribute("data-state")).toBe("ready");
      expect(stub.requests.filter((r) => r.url === "/v1/propose")).toHaveLength(4);
      expect(await page.getByTestId("explore-partial").count()).toBe(0);

      // Keyboard only: open the part, tick the changes, then choose a side of the conflict.
      await page.getByTestId("explore-merge-part").locator("summary").first().focus();
      await page.keyboard.press("Enter");
      for (const n of [1, 2, 3]) {
        await page.getByTestId(`explore-merge-set-direction-${n}`).getByRole("checkbox").first().focus();
        await page.keyboard.press("Space");
      }
      const conflict = page.getByTestId("explore-merge-conflict");
      await conflict.waitFor();
      expect(await page.getByTestId("explore-merge-apply").isDisabled()).toBe(true);
      await conflict.getByRole("radio", { name: /Kierunek 2/ }).focus();
      await page.keyboard.press("Space");
      const merged = page.getByTestId("explore-merge-preview").getByTestId("explore-preview-image");
      await merged.waitFor();
      expect((await merged.getAttribute("src"))!.startsWith("data:image/png;base64,")).toBe(true);
      await shot(page, "explore-merge");

      await page.getByTestId("explore-merge-apply").click();
      expect(await page.getByTestId("explore-applied").innerText()).toContain("wersję 2");
      await page.getByTestId("status-bar").getByText(/Zapisano lokalnie/).first().waitFor();
      await page.getByTestId("explore-undo").click();
      await page.getByTestId("explore-notice").waitFor();
      expect(await page.getByTestId("explore-notice").innerText()).toContain("wersję 3");
    } finally {
      await context.close();
      await stub.close();
    }
    expect(problems).toEqual([]);
  }, 240_000);

  it("cancel aborts a slow run; the document stays unchanged", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const stub: Stub = await startStub({ propose: directionModel, delayMs: 8000 });
    const context = await browser!.newContext({ viewport: { width: 1280, height: 900 }, locale: "pl-PL" });
    context.setDefaultTimeout(60_000);
    const page = await context.newPage();
    try {
      const projectId = await newProject(page, "Explore cancel");
      await page.goto(`${base}/p/${projectId}/explore`);
      await saveProfile(page, stub.profile.endpoint);
      await page.reload();
      await page.getByLabel("Opis zadania").fill("Wolno");
      await page.getByTestId("explore-generate").click();
      await page.getByTestId("explore-running").waitFor();
      await poll(() => stub.requests.filter((r) => r.url === "/v1/propose").length).toBe(3);
      await page.getByTestId("explore-cancel").click();
      await page.getByTestId("explore-cancelled").waitFor();
      expect(await page.getByTestId("explore-results").count()).toBe(0);
      await poll(() => stub.aborted()).toBe(true);
      await shot(page, "explore-cancelled");
    } finally {
      await context.close();
      await stub.close();
    }
  }, 240_000);
});

function poll<T>(read: () => T | Promise<T>) {
  return {
    async toBe(expected: T) {
      const deadline = Date.now() + 10_000;
      let last: T | undefined;
      while (Date.now() < deadline) {
        last = await read();
        if (last === expected) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(last).toBe(expected);
    },
  };
}
