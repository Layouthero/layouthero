/**
 * @vitest-environment node
 *
 * M1-12.01 on a fresh run, not on a committed file: new project -> edit -> save -> undo in the
 * session -> edit -> reload -> undo and redo from the durable history (RS03) -> recovery export,
 * which the native CLI (target/release/lh-cli) and the WASM engine then render byte-identically.
 * This closes neither the M1-12 gate nor its K11 study.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { openRustRenderer } from "@layouthero/renderer";
import { parseRecoveryBundle } from "../storage/serialization.ts";
import { addFrame, createProject, repoDir, requireInCi, startBuiltApp, wasmPath, type BuiltApp } from "../test/builtApp.ts";

const cli = path.join(repoDir, "target/release/lh-cli");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-m112-"));
let app: BuiltApp | null = null;
let browser: Browser | null = null;

beforeAll(async () => {
  try {
    if (!fs.existsSync(cli)) throw new Error("missing target/release/lh-cli");
    browser = await chromium.launch();
    app = await startBuiltApp();
  } catch (error) {
    requireInCi(error instanceof Error ? error.message.split("\n")[0]! : String(error));
  }
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
  fs.rmSync(scratch, { recursive: true, force: true });
});

const frames = (page: Page) => page.getByRole("treeitem", { name: /Ramka 1, ramka/i });
const saved = (page: Page) => page.getByText("Zapisano lokalnie", { exact: true }).waitFor();

/** The same scene from both engines, or the test fails; returns the image. */
async function renderBoth(documentJson: string, document: Parameters<Awaited<ReturnType<typeof openRustRenderer>>["project"]>[0]): Promise<Buffer> {
  const renderer = await openRustRenderer(fs.readFileSync(wasmPath));
  try {
    const scene = renderer.project(document, 1280, 720);
    fs.writeFileSync(path.join(scratch, "document.json"), documentJson);
    execFileSync(cli, ["--root", scratch, "--json", "render", "document.json", "--width", "1280", "--height", "720", "--png", "native.png"], { cwd: scratch });
    const native = fs.readFileSync(path.join(scratch, "native.png"));
    expect(native.equals(Buffer.from(scene.png)), "native and WASM images differ").toBe(true);
    return native;
  } finally {
    renderer.dispose();
  }
}

describe("M1-12.01 fresh end-to-end run", () => {
  it("saves, reopens, undoes and renders its own export in the native CLI", async (ctx) => {
    if (!app || !browser) return ctx.skip();
    const context = await browser.newContext({ locale: "pl-PL", viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const { projectId } = await createProject(page, app.url, "M1-12 run");

    await addFrame(page);
    await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').focus();
    await page.keyboard.press("ControlOrMeta+z");
    await page.getByText("Na tej stronie nie ma warstw.").waitFor();
    await saved(page);

    await addFrame(page);
    await page.reload();
    await frames(page).waitFor();
    await page.getByRole("button", { name: "Cofnij", exact: true }).click();
    await page.getByText("Na tej stronie nie ma warstw.").waitFor();
    expect(await frames(page).count()).toBe(0);
    await page.getByRole("button", { name: "Ponów", exact: true }).click();
    await frames(page).waitFor();
    await saved(page);

    await page.goto(`${app.url}/projects`);
    await page.getByRole("article").getByTestId("project-menu-button").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: "Pobierz kopię odzyskiwania" }).click(),
    ]);
    const bundle = parseRecoveryBundle(fs.readFileSync(await download.path(), "utf8"));
    if (!bundle.ok) throw bundle.error;
    expect(bundle.value.bundle.projectId).toBe(projectId);
    const snapshot = bundle.value.bundle.activeSnapshot;
    const image = await renderBoth(snapshot.documentJson, bundle.value.activeDocument);

    // The comparison must be able to fail: with the frame moved the image is another one.
    const moved = structuredClone(bundle.value.activeDocument);
    moved.manifest.pages[0]!.nodes[0]!.geometry.x += 40;
    const renderer = await openRustRenderer(fs.readFileSync(wasmPath));
    try {
      expect(image.equals(Buffer.from(renderer.project(moved, 1280, 720).png))).toBe(false);
    } finally {
      renderer.dispose();
    }
    expect(pageErrors).toEqual([]);
    await context.close();
  }, 180_000);
});
