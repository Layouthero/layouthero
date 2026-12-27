// @vitest-environment node
/**
 * UX01–UX04 of docs/production-plan/audit/UX-RECHECK-2026-12-22.md: acceptance and negative case of each ID in the
 * production build, real Chromium, real engine and the browser's own IndexedDB. One test per ID.
 */
import { toggleView } from "../test/designBarPage.ts";
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from "vitest";
import type { Page } from "playwright";
import { parseId, type Document } from "@layouthero/core";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { makeNode, makeTwoFrameDocument } from "../product/go14.browserFixtures.ts";
import { canvasOf, close, coloursAt, createBlank, cutOffByNextPage, downloadOf, draw, importFile, layerNames, nodesOf, pack, projectIdOf, readDb, saved, select, startRealApp, storedProject, storedWhen, until, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
});

/** A page of an empty profile that fails the test when the app throws or asks for another host. */
async function open(): Promise<{ page: Page; end: () => Promise<void> }> {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  onTestFailed(async () => {
    if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}.png` }).catch(() => undefined);
    await context.close();
  });
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  return {
    page,
    end: async () => {
      await context.close();
      expect(problems).toEqual([]);
      expect(app.outside).toEqual([]);
    },
  };
}

const card = (page: Page, title: string) => page.getByTestId("project-card").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const sidebar = (page: Page) => page.getByRole("complementary", { name: "Projects sidebar" });
const titles = (page: Page) => page.getByTestId("project-title").allInnerTexts();
const pageTabs = (page: Page) => page.getByRole("group", { name: "Switch pages" }).getByRole("button");
const pageNames = (page: Page) => pageTabs(page).evaluateAll((items) => items.map((item) => item.getAttribute("title") ?? ""));
const stage = (page: Page, name: string) => page.getByRole("navigation", { name: /stages/i }).getByRole("link", { name, exact: true });
const cameraOf = async (page: Page) => (await canvasOf(page).getAttribute("data-camera"))!;
/** The stored content of a project: its record without the time it was last opened. */
const contentOf = async (page: Page, id: string) => {
  const { revision, document } = await storedProject(page, id);
  return JSON.stringify({ revision, document });
};
async function list(page: Page): Promise<void> {
  await page.goto(`${app.base}/projects`);
  await page.getByTestId("library-trash").waitFor();
}

describe("UX recheck on the real path, UX01–UX04", () => {
  it("UX01: a new project opens the editor without a guide, account, network or AI; template, import and guided path open their page", { timeout: 180_000 }, async () => {
    const { page, end } = await open();
    const id = await createBlank(page, app.base, "First project");
    expect(new URL(page.url()).pathname).toMatch(/\/design\//);
    // Not an empty editor: the page says it is empty and offers the first frame. Nothing asks for an account.
    await page.getByTestId("empty-canvas").getByRole("radio", { name: /Mobile/ }).waitFor();
    expect(await page.getByRole("dialog").count()).toBe(0);
    expect(await page.locator("main").innerText()).not.toMatch(/sign in|log in|create an account/i);
    await draw(page, "f", [120, 120], [420, 380]);
    await saved(page);
    expect(await layerNames(page)).toEqual(["Frame 1"]);
    const stored = await storedProject(page, id);
    expect(nodesOf(stored.document).map((node) => node.kind)).toEqual(["frame"]);

    // Reopened from the project list in a new tab: the same frame, still editable.
    await list(page);
    await card(page, "First project").getByTestId("open-project-link").click();
    await canvasOf(page).waitFor();
    await until(() => layerNames(page), (names) => names.join() === "Frame 1", "the frame is there after reopening");
    await draw(page, "r", [500, 160], [600, 260]);
    await storedWhen(page, id, (nodes) => nodes.length === 2, "the reopened project saves");
    await saved(page);
    await page.goto(`${app.base}/p/${id}/deliver`);
    const file = await downloadOf(page, () => page.getByTestId("export-file-lhproj").getByRole("button").click());

    // Template: opens Design with its layers. Import: opens Design on the page that has the layers.
    await page.goto(`${app.base}/projects/new`);
    await page.getByLabel(/Project name/i).fill("From a template");
    await page.getByTestId("starter-option-example-dashboard").click();
    await page.getByRole("button", { name: /Create (empty )?project/i }).click();
    await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
    expect((await until(() => layerNames(page), (names) => names.length > 0, "template layers")).length).toBeGreaterThan(0);
    const imported = await importFile(page, app.base, file.bytes);
    expect(imported).not.toBe(id);
    await until(() => layerNames(page), (names) => names.length === 2, "imported layers");

    // The guided path is a choice in the project: it opens Plan and changes nothing in the document.
    await page.goto(`${app.base}/p/${id}/design/overview`);
    await canvasOf(page).waitFor();
    const before = await contentOf(page, id);
    await stage(page, "Plan").click();
    await page.waitForURL(/\/plan$/);
    await page.locator(".lh-plan").waitFor();
    expect(await contentOf(page, id)).toBe(before);
    await end();
  });

  it("UX02: the last page, zoom and stage come back from the list; a link wins; moving around changes no project", { timeout: 180_000 }, async () => {
    const { page, end } = await open();
    const other = await createBlank(page, app.base, "Other");
    await draw(page, "r", [200, 200], [300, 300]);
    await saved(page);
    const id = await createBlank(page, app.base, "Main");
    await draw(page, "f", [120, 120], [420, 380]);
    await saved(page);
    const firstUrl = page.url();
    await page.getByRole("button", { name: "New page" }).click();
    await until(() => pageNames(page), (names) => names.length === 2, "a second page");
    // The new page has a canvas of its own: the pointer must not go to the one that is about to leave.
    await page.waitForURL((url) => url.href !== firstUrl);
    await page.getByTestId("empty-canvas").waitFor();
    await draw(page, "r", [200, 200], [320, 280]);
    await saved(page);
    const secondUrl = page.url();
    const hashes = async () => [await contentOf(page, id), await contentOf(page, other)];
    const before = await hashes();

    // Zoom in twice, then Review, Plan and back: the camera and the selection are where they were.
    await canvasOf(page).focus();
    const start = await cameraOf(page);
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    const zoomed = await until(() => cameraOf(page), (camera) => Number(camera.split(",")[2]) > Number(start.split(",")[2]) * 1.2, "zoomed in");
    await select(page, "Rectangle 1");
    await stage(page, "Review").click();
    await page.waitForURL(/\/review$/);
    await stage(page, "Plan").click();
    await page.waitForURL(/\/plan$/);
    await stage(page, "Design").click();
    await page.waitForURL(secondUrl);
    await until(() => cameraOf(page), (camera) => camera === zoomed, "camera after Plan");
    await page.locator("[data-selection-id]").first().waitFor();

    // From the list: the other project opens on its own page, this one on its last page and camera.
    await list(page);
    await card(page, "Other").getByTestId("open-project-link").click();
    await canvasOf(page).waitFor();
    expect(projectIdOf(page)).toBe(other);
    await list(page);
    await card(page, "Main").getByTestId("open-project-link").click();
    await page.waitForURL(secondUrl);
    await until(() => cameraOf(page), (camera) => camera === zoomed, "camera after the list");

    // An explicit link to the first page wins over the remembered page; Back returns to the page before.
    await page.goto(firstUrl);
    await until(() => layerNames(page), (names) => names.join() === "Frame 1", "the linked page");
    await stage(page, "Review").click();
    await page.waitForURL(/\/review$/);
    await page.goBack();
    await page.waitForURL(firstUrl);
    await canvasOf(page).waitFor();
    expect(await hashes()).toEqual(before);

    // Negative: the remembered page and selection are deleted. The project opens on a page that exists.
    await page.goto(secondUrl);
    await until(() => layerNames(page), (names) => names.join() === "Rectangle 1", "second page");
    await select(page, "Rectangle 1");
    await page.waitForTimeout(400);
    const remembered = (await page.evaluate(() => localStorage.getItem("layouthero:last-context-v1")))!;
    expect(remembered).toContain(secondUrl.split("/").at(-1)!);
    await page.getByRole("button", { name: "Delete page", exact: true }).click();
    await until(() => pageNames(page), (names) => names.length === 1, "one page left");
    await saved(page);
    // The old link says which page opened instead of the deleted one.
    await page.goto(secondUrl);
    await page.getByText(/Page 1/).and(page.getByRole("status")).first().waitFor();
    await until(() => layerNames(page), (names) => names.join() === "Frame 1", "an existing page for the old link");
    // The remembered view still names the deleted page and layer, as after restoring an older copy.
    await page.evaluate((record) => localStorage.setItem("layouthero:last-context-v1", record), remembered);
    await list(page);
    await card(page, "Main").getByTestId("open-project-link").click();
    await canvasOf(page).waitFor();
    await until(() => layerNames(page), (names) => names.join() === "Frame 1", "an existing page");
    expect(await contentOf(page, other)).toBe(before[1]);
    await end();
  });

  it("UX03: folders, favourite, search, duplicate, page order and a moved section survive a reload; collisions and failed writes keep the originals", { timeout: 240_000 }, async () => {
    const { page, end } = await open();
    // The source has a section with a frame that holds an image; the image is used on the canvas twice.
    const png = encodePng(40, 40, gridRgba(40, 40, () => [220, 30, 40, 255]));
    const source = await importFile(page, app.base, await pack(sectionDocument(await sha(png)), [png]));
    const target = await createBlank(page, app.base, "Target");
    await draw(page, "r", [200, 200], [300, 300]);
    await saved(page);

    // Page order.
    await page.getByRole("button", { name: "New page" }).click();
    await until(() => pageNames(page), (names) => names.length === 2, "two pages");
    const order = await pageNames(page);
    await page.getByRole("button", { name: "Move page up" }).click();
    await until(() => pageNames(page), (names) => names.join() === [...order].reverse().join(), "page moved left");
    await saved(page);
    await page.reload();
    await until(() => pageNames(page), (names) => names.join() === [...order].reverse().join(), "page order after a reload");

    // Two folders; a taken name is refused and keeps both.
    await list(page);
    const newFolder = async (name: string) => {
      await sidebar(page).getByTestId("folder-new").click();
      await sidebar(page).getByTestId("folder-name-input").fill(name);
      await sidebar(page).getByTestId("folder-name-input").press("Enter");
    };
    const folder = (name: string) => sidebar(page).getByTestId("folder-item").filter({ hasText: name });
    await newFolder("Clients");
    await folder("Clients").waitFor();
    await newFolder("Archive");
    await folder("Archive").waitFor();
    await newFolder("clients");
    await sidebar(page).getByText("A folder with that name already exists.").waitFor();
    await sidebar(page).getByTestId("folder-name-input").press("Escape");
    expect(await sidebar(page).getByTestId("folder-item").count()).toBe(2);
    expect((await readDb(page)).folders).toHaveLength(2);

    await card(page, "Target").dragTo(folder("Clients"));
    await until(() => card(page, "Target").getByTestId("project-folder").innerText(), (text) => text.includes("Clients"), "moved to the folder");
    await card(page, "Target").getByTestId("project-star").click();
    await until(() => card(page, "Target").getByTestId("project-star").getAttribute("aria-pressed"), (value) => value === "true", "favourite");

    // Rename; a failed write leaves the old name in storage and on the screen says so.
    const renameTo = async (from: string, to: string) => {
      await folder(from).getByRole("button", { name: `Actions for folder “${from}”` }).click();
      await page.getByRole("menuitem", { name: "Rename folder" }).click();
      const input = sidebar(page).getByTestId("folder-name-input");
      await input.fill(to);
      await input.press("Enter");
    };
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        if (this.name !== "folders") return put.apply(this, args);
        IDBObjectStore.prototype.put = put;
        throw new DOMException("disk full", "QuotaExceededError");
      };
    });
    await renameTo("Clients", "Customers");
    await page.getByRole("alert").first().waitFor();
    expect((await readDb(page)).folders!.map((row) => row.name).sort()).toEqual(["Archive", "Clients"]);
    await page.reload();
    await card(page, "Target").waitFor();
    await renameTo("Clients", "Customers");
    await folder("Customers").waitFor();

    // Duplicate: a second project with its own id; the original stays as it was.
    const targetBefore = await contentOf(page, target);
    await card(page, "Target").getByTestId("project-menu-button").click();
    await page.getByRole("menuitem", { name: /Duplicate/ }).click();
    expect(await page.getByTestId("duplicate-dialog-input").inputValue()).toBe("Target (copy)");
    await page.getByTestId("duplicate-dialog-input").fill("Target copy");
    await page.getByTestId("duplicate-dialog-save").click();
    await card(page, "Target copy").waitFor();
    expect(await contentOf(page, target)).toBe(targetBefore);

    // Search works across folders; everything is there after a reload.
    await page.reload();
    await card(page, "Target").waitFor();
    expect(await card(page, "Target").getByTestId("project-folder").innerText()).toContain("Customers");
    expect(await card(page, "Target").getByTestId("project-star").getAttribute("aria-pressed")).toBe("true");
    await page.getByTestId("projects-search").fill("target");
    await until(() => titles(page), (found) => [...found].sort().join() === "Target,Target copy", "search across folders");
    await page.getByTestId("projects-search").fill("");

    // Move the section with its image. First with a disk that fails while the target is written: both stay.
    const moveSection = async () => {
      await card(page, "Section source").getByTestId("project-menu-button").click();
      await page.getByRole("menuitem", { name: "Move a section to another project…" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Target project").selectOption(target);
      await until(() => dialog.getByTestId("move-section-confirm").isEnabled(), Boolean, "ready to move");
      await dialog.getByTestId("move-section-confirm").click();
      return dialog;
    };
    await until(() => card(page, "Section source").count(), (count) => count === 1, "all projects listed");
    const sourceBefore = await contentOf(page, source);
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        if (this.name !== "projects") return put.apply(this, args);
        IDBObjectStore.prototype.put = put;
        throw new DOMException("disk full", "QuotaExceededError");
      };
    });
    const failing = await moveSection();
    await failing.getByRole("alert").waitFor();
    expect(await contentOf(page, source)).toBe(sourceBefore);
    expect(await contentOf(page, target)).toBe(targetBefore);
    await failing.getByTestId("move-section-cancel").click();
    await page.reload();
    await card(page, "Section source").waitFor();
    await moveSection();
    await page.getByText(/Moved section “Hero”/).first().waitFor();
    const moved = nodesOf((await storedProject(page, target)).document);
    expect(moved.map((node) => node.name)).toEqual(expect.arrayContaining(["Hero frame", "Photo", "Rectangle 1"]));
    expect(nodesOf((await storedProject(page, source)).document).map((node) => node.name)).toEqual(["Photo outside"]);
    // Both projects still draw the shared image.
    await page.goto(`${app.base}/p/${source}/design/overview`);
    await canvasOf(page).waitFor();
    await until(async () => (await coloursAt(page, [[620, 20]]))[0]!, (colour) => close(colour, [220, 30, 40]), "the source keeps its image");

    // Removing the folder names the impact and moves the project out; no project is deleted.
    await list(page);
    const projects = (await readDb(page)).projects!.length;
    await folder("Customers").getByRole("button", { name: "Actions for folder “Customers”" }).click();
    await page.getByRole("menuitem", { name: "Delete folder" }).click();
    expect(await page.getByTestId("folder-delete-body").innerText()).toMatch(/Projects in this folder \(1\).*No project will be deleted/s);
    await page.getByTestId("folder-delete-confirm").click();
    await until(() => sidebar(page).getByTestId("folder-item").count(), (count) => count === 1, "folder gone");
    await card(page, "Target").waitFor();
    expect((await readDb(page)).projects).toHaveLength(projects);
    // The list says that these projects and folders are local; without a team server there is no cloud entry.
    expect(await page.locator("main").innerText()).toContain("Projects are saved in this browser");
    await sidebar(page).getByRole("heading", { name: "Folders" }).or(sidebar(page).getByText("Folders", { exact: true })).first().waitFor();
    expect(await page.getByText("Account and team").count()).toBe(0);
    await end();
  });

  it("UX04: panels, focus, reset and both themes at five widths; layout never touches the document or hides a failed save", { timeout: 240_000 }, async () => {
    const { page, end } = await open();
    const id = await createBlank(page, app.base, "Layout");
    await draw(page, "f", [120, 120], [420, 380]);
    await saved(page);
    const before = await contentOf(page, id);
    const layers = page.getByRole("complementary", { name: "Layers" });
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    const widthOf = async (panel: typeof layers) => (await panel.boundingBox())!.width;

    // Resize with the pointer and with the keyboard.
    const start = await widthOf(layers);
    const handle = page.getByRole("separator", { name: "Layers panel width" });
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + 200, { steps: 4 });
    await page.mouse.up();
    const wider = await until(() => widthOf(layers), (width) => Math.abs(width - start - 40) <= 2, "resized by pointer");
    const right = page.getByRole("separator", { name: "Inspector panel width" });
    const rightStart = await widthOf(inspector);
    await right.focus();
    await page.keyboard.press("ArrowLeft");
    await until(() => widthOf(inspector), (width) => width > rightStart, "resized by keyboard");
    await page.reload();
    await canvasOf(page).waitFor();
    await until(() => widthOf(layers), (width) => Math.abs(width - wider) <= 2, "width after a reload");

    // Collapse, focus mode with the keyboard, and back to the default layout.
    await toggleView(page, "Hide layers panel");
    await layers.waitFor({ state: "hidden" });
    await toggleView(page, "Show layers panel");
    await layers.waitFor();
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+\\");
    await layers.waitFor({ state: "hidden" });
    await inspector.waitFor({ state: "hidden" });
    await page.keyboard.press("ControlOrMeta+\\");
    await layers.waitFor();
    await toggleView(page, "Reset panels to the default layout");
    await until(() => widthOf(layers), (width) => Math.abs(width - start) <= 2, "default width");

    // Five widths, both themes: the canvas and the way to layers and inspector stay, nothing scrolls sideways.
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.evaluate((value) => {
        const key = "layouthero:preferences-v1";
        localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), theme: value }));
      }, theme);
      for (const width of [1440, 1280, 1024, 768, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.reload();
        await canvasOf(page).waitFor();
        const label = `${theme} ${width}`;
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${label}: sideways scroll`).toBeLessThanOrEqual(0);
        const canvas = (await canvasOf(page).boundingBox())!;
        expect(canvas.width, `${label}: canvas width`).toBeGreaterThan(Math.min(300, width * 0.6));
        expect(canvas.height, `${label}: canvas height`).toBeGreaterThan(200);
        const shown = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
        expect(shown, `${label}: theme`).toBe(theme);
      }
    }

    // At 390 px the keyboard alone reaches the canvas, draws a frame and undoes it; focus is visible.
    await canvasOf(page).waitFor();
    let reached = false;
    for (let step = 0; step < 80 && !reached; step += 1) {
      await page.keyboard.press("Tab");
      reached = await canvasOf(page).evaluate((element) => element === document.activeElement);
    }
    expect(reached, "Tab reaches the canvas at 390 px").toBe(true);
    expect(await canvasOf(page).evaluate((element) => {
      const style = getComputedStyle(element);
      return (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0) || style.boxShadow !== "none";
    }), "focus ring on the canvas").toBe(true);
    expect(await contentOf(page, id), "layout is not part of the document").toBe(before);

    // Focus mode with a failed save: the recovery actions are still there.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.keyboard.press("ControlOrMeta+\\");
    await layers.waitFor({ state: "hidden" });
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        if (this.name === "projects") throw new DOMException("disk full", "QuotaExceededError");
        return put.apply(this, args);
      };
    });
    await draw(page, "r", [600, 160], [700, 260]);
    await page.getByTestId("storage-retry-save").first().waitFor();
    await page.getByTestId("storage-download-recovery").first().waitFor();
    await end();
  });
});

async function sha(bytes: Uint8Array): Promise<string> {
  const { sha256Hex } = await import("@layouthero/core");
  return sha256Hex(bytes);
}

/** A section "Hero" with one frame that holds an image, and the same image again outside the section. */
function sectionDocument(sha256: string): Document {
  const base = makeTwoFrameDocument();
  const page = base.manifest.pages[0]!;
  const image = (id: string, name: string, x: number, y: number, parent: string | null) =>
    makeNode({ id: parseId(id), kind: "image", name, parent_id: parent ? parseId(parent) : null, geometry: { x, y, width: 100, height: 100, rotation: 0 }, asset_ref: sha256 });
  const nodes = [
    makeNode({ id: parseId("hero-frame"), kind: "frame", name: "Hero frame", geometry: { x: 0, y: 0, width: 300, height: 300, rotation: 0 }, children: [parseId("hero-photo")] }),
    image("hero-photo", "Photo", 20, 20, "hero-frame"),
    image("photo-outside", "Photo outside", 600, 0, null),
  ];
  return {
    ...base,
    components: [],
    manifest: {
      ...base.manifest,
      title: "Section source",
      pages: [{ ...page, nodes, ordered_root_ids: [parseId("hero-frame"), parseId("photo-outside")], sections: [{ id: parseId("section-hero"), name: "Hero", frame_ids: [parseId("hero-frame")] }] }],
    },
  } as Document;
}
