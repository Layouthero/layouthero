/**
 * @vitest-environment node
 *
 * 0.4.3 "Files on your computer": the connection to a file, on the built app. The real pickers cannot be driven, so
 * a stand-in for the two pickers returns handles of the origin private file system
 * (`navigator.storage.getDirectory()`), which have a real `createWritable`. The stand-in keeps the two rules of the
 * browser that the app has to respect: a picker or a permission question only after a press, and no permission to
 * write after a reload until it is asked again. Chromium walks the whole connection; WebKit and Firefox (LH_ENGINE)
 * have no pickers: "Save as…" downloads and nothing pretends to be connected.
 * LH_SHOTS=<folder> keeps the pictures.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { sha256Hex } from "@layouthero/core";
import {
  canvasOf, createBlank, cutOffByNextPage, downloadOf, draw, exportProject, importFile, layerNames, readDb, saved,
  startRealApp, tempDir, until, withScreen, type RealApp,
} from "../test/realApp.ts";

let app: RealApp;
let folder: string;
beforeAll(async () => {
  app = await startRealApp();
  folder = tempDir("disk-files");
}, 180_000);
afterAll(async () => {
  await app?.close();
  fs.rmSync(folder, { recursive: true, force: true });
  expect(app?.outside ?? []).toEqual([]);
});

const shots = process.env.LH_SHOTS;
async function shot(page: Page, name: string): Promise<void> {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
}

interface Stand {
  __pickName: string;
  __hold: boolean;
  __held: number;
  __release: () => void;
  /** The browser refuses to store a connection, or anything of a project. */
  __refuse: "connections" | "project" | null;
  /** What a press on "Allow" does to a handle. */
  __allow: "give" | "deny" | "dead";
  /** A file gives none of its bytes until the permission is given. */
  __locked: boolean;
}

/** The two pickers over the origin private file system, with the browser's rules about a press and a reload. */
async function installPickers(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    if (window.origin === "null") return;
    const stand = window as unknown as Stand & Record<string, unknown>;
    stand.__pickName = "walkthrough.lhproj";
    stand.__hold = false;
    stand.__held = 0;
    stand.__refuse = null;
    stand.__allow = "give";
    stand.__locked = false;
    let granted = false;
    const pressed = () => {
      if (!navigator.userActivation.isActive) throw new DOMException("only after a press", "SecurityError");
    };
    const pick = async () => {
      pressed();
      const name = stand.__pickName;
      const root = await navigator.storage.getDirectory();
      granted = true;
      return root.getFileHandle(name, { create: true });
    };
    stand.showOpenFilePicker = async () => [await pick()];
    stand.showSaveFilePicker = async () => {
      const handle = await pick();
      // As Chrome: a file picked in the save window is empty by the time the page gets it.
      await (await handle.createWritable()).close();
      return handle;
    };
    const handles = FileSystemHandle.prototype as unknown as Record<string, () => Promise<PermissionState>>;
    handles.queryPermission = async () => (granted ? "granted" : "prompt");
    handles.requestPermission = async () => {
      if (stand.__allow === "dead") throw new DOMException("the handle leads nowhere", "NotFoundError");
      if (stand.__allow === "deny") return "denied";
      if (!granted) pressed();
      granted = true;
      return "granted";
    };
    const getFile = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = async function (this: FileSystemFileHandle) {
      if (stand.__locked && !granted) throw new DOMException("not permitted", "NotAllowedError");
      return getFile.call(this);
    };
    // A picked file is permitted; a locked one stays so until "Allow" or an answer of the question.
    const lockable = pick;
    stand.showOpenFilePicker = async () => {
      const handle = await lockable();
      if (stand.__locked) granted = false;
      return [handle];
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
      const connections = this.transaction.db.name === "layouthero-disk-files";
      if (stand.__refuse === (connections ? "connections" : "project")) throw new DOMException("refused", "QuotaExceededError");
      return put.apply(this, args);
    };
    const close = FileSystemWritableFileStream.prototype.close;
    FileSystemWritableFileStream.prototype.close = async function (this: FileSystemWritableFileStream) {
      if (stand.__hold) {
        stand.__hold = false;
        stand.__held += 1;
        await new Promise<void>((resolve) => (stand.__release = resolve));
      }
      return close.call(this);
    };
  });
}

async function disk(page: Page, name = "walkthrough.lhproj"): Promise<Buffer> {
  return Buffer.from(
    await page.evaluate(async (file) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(file);
      return [...new Uint8Array(await (await handle.getFile()).arrayBuffer())];
    }, name),
  );
}

async function putOnDisk(page: Page, bytes: Buffer, name = "walkthrough.lhproj"): Promise<void> {
  await page.evaluate(
    async ([file, data]) => {
      const root = await navigator.storage.getDirectory();
      const writable = await (await root.getFileHandle(file as string, { create: true })).createWritable();
      await writable.write(new Uint8Array(data as number[]));
      await writable.close();
    },
    [name, [...bytes]] as const,
  );
}

/** What the app's own import finds in these bytes: the names of the layers and the pictures. */
async function imported(bytes: Buffer): Promise<{ layers: string[]; pictures: string[] }> {
  const context = await app.context();
  const page = await context.newPage();
  try {
    await importFile(page, app.base, bytes);
    const stored = await readDb(page);
    return {
      layers: await layerNames(page),
      pictures: (stored.assetBlobs ?? stored.assets ?? []).map((row) => String(row.bytes ?? row.data)),
    };
  } finally {
    await context.close();
  }
}

const palette = async (page: Page, command: string) => {
  await page.keyboard.press("ControlOrMeta+K");
  await page.getByPlaceholder(/command|polece/i).fill(command);
  await page.getByRole("option", { name: new RegExp(command) }).first().click();
};

const bar = (page: Page) => page.locator(".lh-disk-file-status");
const barState = (page: Page, state: "saved" | "notWritten" | "notConnected") =>
  until(async () => ((await bar(page).count()) ? bar(page).getAttribute("data-disk-state") : null), (now) => now === state, `the top bar says ${state}`);
const save = (page: Page) => page.keyboard.press("ControlOrMeta+S");
const notice = (page: Page) => page.getByTestId("editor-notice");
const question = (page: Page) => page.getByRole("dialog", { name: /was changed outside LayoutHero|został zmieniony poza LayoutHero/ });

/** A JPEG as a camera writes it: upright, with its maker in the EXIF block. */
/** The project's name in the header is shown whole, not squeezed by the file line. */
const nameWhole = async (page: Page) =>
  expect(await page.locator(".lh-bar-project > span").first().evaluate((el) => el.scrollWidth - el.clientWidth), "project name clipped").toBeLessThanOrEqual(0);

/** The question's buttons stand in one row on a wide screen. */
const oneRow = async (page: Page) => {
  const tops = await question(page).locator(".lh-modal-foot button").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(tops).size, `button rows: ${tops.join(",")}`).toBe(1);
};

/** No button of the header lies over another one. */
const noOverlap = async (page: Page) => {
  const boxes = await page.locator(".lh-header button").evaluateAll((all) =>
    all.map((el) => ({ name: el.getAttribute("aria-label") ?? el.textContent ?? "", box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 1 && box.height > 1)
      .map(({ name, box }) => ({ name, left: box.left, right: box.right, top: box.top, bottom: box.bottom })));
  const over = boxes.flatMap((a, i) => boxes.slice(i + 1)
    .filter((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
    .map((b) => `${a.name} / ${b.name}`));
  expect(over, "header buttons over each other").toEqual([]);
};

/** The widths where the header is tight: the name of the project and of the file stay whole, nothing overlaps. */
async function narrower(page: Page, state: "notWritten" | "notConnected", name: string): Promise<void> {
  for (const width of [1280, 1279, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    await barState(page, state);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await shot(page, `${name}-${width}-light-pl`);
    await nameWhole(page);
    await noOverlap(page);
    expect(await bar(page).count()).toBe(1);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}

/** Every one of these texts has 4.5:1 against what is behind it. */
async function contrast(page: Page, selector: string): Promise<void> {
  const low = await page.locator(selector).evaluateAll((all) => {
    const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (colour: string) => {
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = colour;
      pixel.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255] as const;
    };
    const behind = (element: Element | null): readonly number[] => {
      if (!element) return [255, 255, 255];
      const [r, g, b, a] = rgba(getComputedStyle(element).backgroundColor);
      if (a === 1) return [r, g, b];
      const under = behind(element.parentElement);
      return [r, g, b].map((value, i) => value * a + under[i]! * (1 - a));
    };
    const light = (colour: readonly number[]) => {
      const [r, g, b] = colour.map((value) => {
        const part = value / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    return all.flatMap((element) => {
      const text = light(rgba(getComputedStyle(element).color));
      const back = light(behind(element));
      const ratio = (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
      return ratio < 4.5 ? [`${element.textContent}: ${ratio.toFixed(2)}`] : [];
    });
  });
  expect(low, "contrast under 4.5:1").toEqual([]);
}

async function photo(page: Page): Promise<Buffer> {
  const written = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 100;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "rgb(30,120,80)";
    context.fillRect(0, 0, 160, 100);
    context.fillStyle = "rgb(230,200,60)";
    context.fillRect(20, 20, 60, 60);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((made) => done(made!), "image/jpeg", 0.95));
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  const maker = [...Buffer.from("LayoutHeroCam\0", "latin1")];
  // APP1 "Exif": a big-endian TIFF with one entry, Make (0x010F), whose text follows the directory.
  const tiff = [77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 15, 0, 2, 0, 0, 0, maker.length, 0, 0, 0, 26, 0, 0, 0, 0, ...maker];
  const body = [69, 120, 105, 102, 0, 0, ...tiff];
  const mark = [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  return Buffer.from([...written.slice(0, 2), ...mark, ...written.slice(2)]);
}

async function drop(page: Page, file: string, offset = { x: 500, y: 300 }): Promise<void> {
  const box = (await page.getByRole("application").boundingBox())!;
  const at = { x: box.x + offset.x, y: box.y + offset.y };
  const session = await page.context().newCDPSession(page);
  const data = { items: [], files: [file], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"] as const) await session.send("Input.dispatchDragEvent", { type, ...at, data });
  await session.detach();
}

async function inPage(options: Parameters<RealApp["context"]>[0], run: (page: Page, context: BrowserContext) => Promise<void>): Promise<void> {
  const context = await app.context(options);
  await installPickers(context);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await run(page, context);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

/** A file of another project, as somebody else could put it in the place of ours. */
async function theirFile(layerKey: "o" | "f"): Promise<Buffer> {
  const context = await app.context();
  const page = await context.newPage();
  try {
    await createBlank(page, app.base, "Theirs");
    await draw(page, layerKey, [200, 200], [320, 300]);
    await saved(page);
    return (await exportProject(page)).bytes;
  } finally {
    await context.close();
  }
}

const reload = async (page: Page) => {
  await page.reload();
  // By its role alone: its name is in the language of the interface.
  await page.getByRole("application").waitFor();
  // Until the engine is there the canvas takes no drawing.
  await page.getByTestId("canvas-loading").waitFor({ state: "detached" });
};

describe("0.4.3 disk files on the built app", () => {
  it("Chromium: save, edit during a write, reload, allow, each answer of the question, a second project", { timeout: 600_000 }, async () => {
    if (app.engine !== "chromium") return;
    await inPage({}, async (page) => {
      const first = await createBlank(page, app.base, "Disk walkthrough");

      const jpeg = await photo(page);
      fs.writeFileSync(path.join(folder, "photo.jpg"), jpeg);
      await drop(page, path.join(folder, "photo.jpg"));
      await until(() => layerNames(page), (names) => names.length === 1, "the photo is a layer");

      // Save as: the picker comes in the press, the file holds the project, the photo whole with its EXIF.
      await palette(page, "Save as");
      await barState(page, "saved");
      const kept = await imported(await disk(page));
      expect(kept.layers).toEqual(await layerNames(page));
      expect(kept.pictures).toEqual([`${jpeg.length}:${await sha256Hex(jpeg)}`]);
      await shot(page, "bar-saved-1440-light-en");

      // Autosave alone does not reach the file; Mod+S on the clean document does.
      await draw(page, "r", [80, 80], [180, 160]);
      await saved(page);
      await barState(page, "notWritten");
      await shot(page, "bar-not-written-1440-light-en");
      await save(page);
      await barState(page, "saved");
      expect((await imported(await disk(page))).layers).toHaveLength(2);

      // An edit while the file is being written stays "not written".
      await page.evaluate(() => ((window as unknown as Stand).__hold = true));
      await draw(page, "r", [200, 80], [300, 160]);
      await save(page);
      await until(() => page.evaluate(() => (window as unknown as Stand).__held), (held) => held === 1, "the write is waiting");
      await draw(page, "r", [320, 80], [420, 160]);
      await saved(page);
      await page.evaluate(() => (window as unknown as Stand).__release());
      await until(async () => (await imported(await disk(page))).layers.length, (count) => count === 3, "the held write lands");
      await barState(page, "notWritten");
      await save(page);
      await barState(page, "saved");
      expect((await imported(await disk(page))).layers).toHaveLength(4);

      // The tab goes away in the middle of a write: the file is the old one, whole, and the project has everything.
      const old = await disk(page);
      await draw(page, "r", [440, 80], [520, 160]);
      await saved(page);
      await page.evaluate(() => ((window as unknown as Stand).__hold = true));
      await save(page);
      await until(() => page.evaluate(() => (window as unknown as Stand).__held), (held) => held === 2, "the second write is waiting");
      await reload(page);
      expect((await disk(page)).equals(old)).toBe(true);
      expect(await layerNames(page)).toHaveLength(5);
      await barState(page, "notConnected");
      await save(page);
      await barState(page, "saved");
      await expect(question(page).count()).resolves.toBe(0);
      expect((await imported(await disk(page))).layers).toHaveLength(5);
      await page.keyboard.press("ControlOrMeta+Z");
      await saved(page);
      await save(page);
      await barState(page, "saved");

      // After a reload the browser wants a press again.
      await reload(page);
      await barState(page, "notConnected");
      await shot(page, "bar-not-connected-1440-light-en");
      await page.getByRole("button", { name: "Allow", exact: true }).click();
      await barState(page, "saved");

      // Mod+S is a press too: it asks and writes.
      await reload(page);
      await barState(page, "notConnected");
      await draw(page, "r", [80, 200], [180, 280]);
      await save(page);
      await barState(page, "saved");
      expect((await imported(await disk(page))).layers).toHaveLength(5);
      const mine = (await layerNames(page)).length;

      // Changed outside: Cancel leaves both as they are.
      const theirs = await theirFile("o");
      const theirLayers = (await imported(theirs)).layers;
      await putOnDisk(page, theirs);
      await save(page);
      await question(page).waitFor();
      // Each of the two versions is told apart: its title, what it holds, when it changed.
      await question(page).getByText(/^“Theirs”: 1 page, 1 layer, last change /).waitFor();
      await question(page).getByText(new RegExp(`^“Disk walkthrough”: 1 page, ${mine} layers, last change `)).waitFor();
      await shot(page, "question-1440-light-en");
      await question(page).getByRole("button", { name: "Cancel" }).click();
      expect((await disk(page)).equals(theirs)).toBe(true);
      await barState(page, "notWritten");

      // Save as: a new file gets the project, the changed one stays.
      await save(page);
      await question(page).waitFor();
      await page.evaluate(() => ((window as unknown as Stand).__pickName = "copy.lhproj"));
      await question(page).getByRole("button", { name: "Save as…" }).click();
      await barState(page, "saved");
      await until(() => bar(page).innerText(), (text) => text.includes("copy.lhproj"), "connected to the copy");
      expect((await imported(await disk(page, "copy.lhproj"))).layers).toHaveLength(mine);
      expect((await disk(page)).equals(theirs)).toBe(true);

      // Keep mine: the file takes the project.
      await putOnDisk(page, theirs, "copy.lhproj");
      await draw(page, "r", [200, 200], [300, 280]);
      await save(page);
      await question(page).waitFor();
      await question(page).getByRole("button", { name: "Keep mine" }).click();
      await barState(page, "saved");
      expect((await imported(await disk(page, "copy.lhproj"))).layers).toHaveLength(mine + 1);

      // Open the disk version: the open project takes it, the browser version is a named point, no second question.
      await putOnDisk(page, theirs, "copy.lhproj");
      await save(page);
      await question(page).waitFor();
      await question(page).getByRole("button", { name: "Open the disk version" }).click();
      await until(() => layerNames(page), (names) => names.join() === theirLayers.join(), "the disk version is on the canvas");
      await barState(page, "saved");
      expect(page.url()).toContain(`/p/${first}/`);
      await saved(page);
      await reload(page);
      await until(() => layerNames(page), (names) => names.join() === theirLayers.join(), "the disk version is kept after a reload");
      await page.getByRole("button", { name: "Allow", exact: true }).click();
      await barState(page, "saved");
      await save(page);
      await page.waitForTimeout(1500);
      await expect(question(page).count()).resolves.toBe(0);
      expect((await imported(await disk(page, "copy.lhproj"))).layers).toEqual(theirLayers);
      await palette(page, "History");
      await page.getByRole("dialog").getByText("Before opening the disk version").first().waitFor();
      await page.keyboard.press("Escape");

      // A second project takes the file, and the first one has none; the first takes it back, and "Open file…" leads there.
      const second = await createBlank(page, app.base, "Second project");
      await expect(bar(page).count()).resolves.toBe(0);
      await page.evaluate(() => ((window as unknown as Stand).__pickName = "copy.lhproj"));
      await palette(page, "Save as");
      await until(() => notice(page).innerText(), (text) => text.startsWith("Saved to copy.lhproj. The project “Theirs” no longer has a file."), "the file is taken");
      expect((await imported(await disk(page, "copy.lhproj"))).layers).toEqual([]);
      await page.goto(`${app.base}/p/${first}`);
      await canvasOf(page).waitFor();
      await expect(bar(page).count()).resolves.toBe(0);
      await page.evaluate(() => ((window as unknown as Stand).__pickName = "copy.lhproj"));
      await palette(page, "Save as");
      await barState(page, "saved");
      expect((await imported(await disk(page, "copy.lhproj"))).layers).toEqual(theirLayers);
      await page.goto(`${app.base}/p/${second}`);
      await canvasOf(page).waitFor();
      await page.evaluate(() => ((window as unknown as Stand).__pickName = "copy.lhproj"));
      await palette(page, "Open file");
      await page.waitForURL(new RegExp(`/p/${first}/`));

      // Changed outside and opened from the second project: the first one asks.
      await page.goto(`${app.base}/p/${second}`);
      await canvasOf(page).waitFor();
      await putOnDisk(page, await theirFile("f"), "copy.lhproj");
      await page.evaluate(() => ((window as unknown as Stand).__pickName = "copy.lhproj"));
      await palette(page, "Open file");
      await page.waitForURL(new RegExp(`/p/${first}/`));
      await question(page).waitFor();
      await question(page).getByRole("button", { name: "Cancel" }).click();

      // The file is deleted: said, with the way out.
      await canvasOf(page).waitFor();
      if (await page.getByRole("button", { name: "Allow", exact: true }).count()) await page.getByRole("button", { name: "Allow", exact: true }).click();
      await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry("copy.lhproj"));
      await draw(page, "r", [420, 320], [480, 360]);
      await save(page);
      await until(() => notice(page).innerText(), (text) => text.includes("copy.lhproj was moved or deleted"), "gone is said");
    });
  });

  for (const locale of ["en", "pl"] as const) {
    for (const scheme of ["light", "dark"] as const) {
      it(`Chromium: the three states and the question, 1440 ${scheme} ${locale}`, { timeout: 180_000 }, async () => {
        if (app.engine !== "chromium" || !shots) return;
        await inPage({ colorScheme: scheme }, async (page) => {
          // The form that makes a project is read in English; the language is set after it.
          await createBlank(page, app.base, "Landing");
          await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
          await reload(page);
          await palette(page, locale === "en" ? "Save as" : "Zapisz jako");
          await barState(page, "saved");
          await shot(page, `bar-saved-1440-${scheme}-${locale}`);
          await nameWhole(page);
          await noOverlap(page);
          const canvas = page.getByRole("application");
          await canvas.focus();
          await page.keyboard.press("r");
          const box = (await canvas.boundingBox())!;
          await page.mouse.move(box.x + 80, box.y + 80);
          await page.mouse.down();
          await page.mouse.move(box.x + 180, box.y + 160, { steps: 5 });
          await page.mouse.up();
          await barState(page, "notWritten");
          await page.waitForTimeout(1500);
          await shot(page, `bar-not-written-1440-${scheme}-${locale}`);
          await nameWhole(page);
          await noOverlap(page);
          if (scheme === "light" && locale === "pl") await narrower(page, "notWritten", "bar-not-written");
          await contrast(page, ".lh-disk-file-status > span");
          await putOnDisk(page, await theirFile("o"));
          await save(page);
          await question(page).waitFor();
          await shot(page, `question-1440-${scheme}-${locale}`);
          await contrast(page, "[role=dialog] dd, [role=dialog] dt, [role=dialog] button, [role=dialog] h2");
          const scrim = (await page.locator(".lh-modal-overlay").boundingBox())!;
          expect([scrim.x, scrim.width], "the scrim covers the window").toEqual([0, 1440]);
          await oneRow(page);
          await page.keyboard.press("Escape");
          await reload(page);
          await barState(page, "notConnected");
          await shot(page, `bar-not-connected-1440-${scheme}-${locale}`);
          await nameWhole(page);
          await noOverlap(page);
          if (scheme === "light" && locale === "pl") {
            await narrower(page, "notConnected", "bar-not-connected");
          }
        });
      });
    }
  }

  for (const [locale, scheme] of [["en", "light"], ["pl", "dark"]] as const) {
    it(`Chromium: the three states and the question, 390 ${scheme} ${locale}`, { timeout: 180_000 }, async () => {
      if (app.engine !== "chromium") return;
      await inPage({ colorScheme: scheme }, async (page) => {
        await createBlank(page, app.base, "Phone");
        await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
        await reload(page);
        await palette(page, locale === "en" ? "Save as" : "Zapisz jako");
        await barState(page, "saved");
        await page.setViewportSize({ width: 390, height: 844 });
        await barState(page, "saved");
        await shot(page, `bar-saved-390-${scheme}-${locale}`);
        const canvas = page.getByRole("application");
        await canvas.focus();
        await page.keyboard.press("r");
        const area = (await canvas.boundingBox())!;
        await page.mouse.move(area.x + 80, area.y + 80);
        await page.mouse.down();
        await page.mouse.move(area.x + 180, area.y + 160, { steps: 5 });
        await page.mouse.up();
        await barState(page, "notWritten");
        await page.waitForTimeout(1500);
        await shot(page, `bar-not-written-390-${scheme}-${locale}`);
        await putOnDisk(page, await theirFile("o"));
        await save(page);
        await question(page).waitFor();
        const box = (await question(page).boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(390);
        expect(box.y + box.height).toBeLessThanOrEqual(844);
        await shot(page, `question-390-${scheme}-${locale}`);
        await page.keyboard.press("Escape");
        await reload(page);
        await barState(page, "notConnected");
        const line = (await bar(page).boundingBox())!;
        expect(line.x).toBeGreaterThanOrEqual(0);
        expect(line.x + line.width).toBeLessThanOrEqual(390);
        await shot(page, `bar-not-connected-390-${scheme}-${locale}`);
      });
    });
  }

  for (const locale of ["en", "pl"] as const) {
    for (const width of [1440, 390] as const) {
      it(`Chromium: every other thing the file has to say, ${width} ${locale}`, { timeout: 300_000 }, async () => {
        if (app.engine !== "chromium") return;
        const said = {
          en: { saveAs: "Save as", open: "Open file", allow: "Allow", keep: "Keep mine" },
          pl: { saveAs: "Zapisz jako", open: "Otwórz plik", allow: "Zezwól", keep: "Zachowaj moją wersję" },
        }[locale];
        await inPage({ viewport: { width: 1440, height: 1000 } }, async (page, context) => {
          const set = <K extends "__refuse" | "__allow" | "__locked" | "__pickName">(key: K, value: Stand[K]) =>
            page.evaluate(([k, v]) => ((window as unknown as Record<string, unknown>)[k as string] = v), [key, value] as const);
          const allow = () => page.getByRole("button", { name: said.allow, exact: true }).click();
          const says = async (en: string, pl: string, name: string) => {
            const text = locale === "en" ? en : pl;
            // Words and place in one reading: an editor being left says it too, and is gone a moment later.
            const now = await until(
              () => notice(page).evaluate((el) => {
                const { left, right } = el.getBoundingClientRect();
                return { text: (el as HTMLElement).innerText, left, right, cut: el.scrollWidth - el.clientWidth };
              }),
              (read) => read.text.includes(text),
              `the notice says ${name}`);
            expect(now.left, `${name} inside the window`).toBeGreaterThanOrEqual(0);
            expect(now.right).toBeLessThanOrEqual(width);
            expect(now.cut, `${name} cut off`).toBeLessThanOrEqual(1);
            await shot(page, `said-${name}-${width}-${locale}`);
          };
          // The status line, in either language.
          const kept = () => page.locator(".lh-statusbar-save > span").filter({ hasText: /Saved locally|Zapisano lokalnie/ }).first().waitFor({ state: "attached" });
          const rectangle = async (y: number) => {
            const canvas = page.getByRole("application");
            await canvas.focus();
            await page.keyboard.press("r");
            const area = (await canvas.boundingBox())!;
            await page.mouse.move(area.x + 40, area.y + y);
            await page.mouse.down();
            await page.mouse.move(area.x + 120, area.y + y + 40, { steps: 5 });
            await page.mouse.up();
          };
          const first = await createBlank(page, app.base, "Messages");
          await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
          await reload(page);
          await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
          await rectangle(80);

          // Written, but the connection is not stored.
          await set("__refuse", "connections");
          await palette(page, said.saveAs);
          await says(
            "walkthrough.lhproj is written, but this browser could not remember the connection.",
            "Zapisano do walkthrough.lhproj, ale ta przeglądarka nie zapamiętała połączenia z plikiem.",
            "not-remembered");
          await barState(page, "saved");
          await set("__refuse", null);
          await palette(page, said.saveAs);
          await barState(page, "saved");

          // The file is written and only the note of it is refused: after a reload it is still this project's.
          await rectangle(140);
          // A frame and a text too: what the storage hands back after the reload has to be the same project.
          for (const [key, y] of [["f", 320], ["t", 380]] as const) {
            const canvas = page.getByRole("application");
            await canvas.focus();
            await page.keyboard.press(key);
            const area = (await canvas.boundingBox())!;
            await page.mouse.move(area.x + 40, area.y + y);
            await page.mouse.down();
            await page.mouse.move(area.x + 140, area.y + y + 40, { steps: 5 });
            await page.mouse.up();
            if (key === "t") {
              await page.keyboard.type("Text");
              await page.keyboard.press("ControlOrMeta+Enter");
            }
          }
          await kept();
          await set("__refuse", "connections");
          const before = await disk(page);
          await save(page);
          await until(async () => (await disk(page)).equals(before), (same) => !same, "the file is written");
          await barState(page, "saved");
          await reload(page);
          await allow();
          await barState(page, "saved");
          await expect(question(page).count()).resolves.toBe(0);

          // A picture added after the write is not in the file.
          const jpeg = await photo(page);
          fs.writeFileSync(path.join(folder, "late.jpg"), jpeg);
          await drop(page, path.join(folder, "late.jpg"), { x: width / 2, y: 300 });
          await barState(page, "notWritten");
          await save(page);
          await barState(page, "saved");

          // The browser cannot keep the project; the file still takes it.
          await rectangle(200);
          await kept();
          await set("__refuse", "project");
          await rectangle(260);
          await set("__pickName", "rescue.lhproj");
          await palette(page, said.saveAs);
          await says(
            "Saved to rescue.lhproj, but this browser could not save the project.",
            "Zapisano do rescue.lhproj, ale ta przeglądarka nie zapisała projektu.",
            "saved-not-in-browser");
          await set("__refuse", null);
          await save(page);
          await kept();
          await barState(page, "saved");

          // "Allow" with a refusal, and with a handle that leads nowhere.
          await reload(page);
          await barState(page, "notConnected");
          await set("__allow", "deny");
          await allow();
          await says(
            "Permission to write to rescue.lhproj was denied.",
            "Odmówiono zezwolenia na zapis do rescue.lhproj.",
            "denied");
          await reload(page);
          await set("__allow", "dead");
          await allow();
          await says(
            "This browser can no longer reach rescue.lhproj.",
            "Ta przeglądarka nie ma już dostępu do rescue.lhproj.",
            "handle-lost");

          // The question about a file nobody could read, and one press of Keep mine.
          await putOnDisk(page, await theirFile("o"), "rescue.lhproj");
          await reload(page);
          await barState(page, "notConnected");
          await set("__locked", true);
          await set("__pickName", "rescue.lhproj");
          await palette(page, said.open);
          await question(page).waitFor();
          await question(page).getByText(locale === "en" ? /could not read it/ : /nie mogła odczytać pliku/).waitFor();
          const dialog = (await question(page).boundingBox())!;
          expect(dialog.x).toBeGreaterThanOrEqual(0);
          expect(dialog.x + dialog.width).toBeLessThanOrEqual(width);
          await shot(page, `said-not-read-${width}-${locale}`);
          await question(page).getByRole("button", { name: said.keep }).click();
          await barState(page, "saved");
          await expect(question(page).count()).resolves.toBe(0);
          await set("__locked", false);
          // Mine: four rectangles, a frame, a text and the picture. (The layers panel is closed on a narrow screen.)
          expect((await imported(await disk(page, "rescue.lhproj"))).layers).toHaveLength(7);

          // A project opens from a file although its connection cannot be stored.
          await putOnDisk(page, await theirFile("f"), "theirs.lhproj");
          await set("__pickName", "theirs.lhproj");
          await set("__refuse", "connections");
          await palette(page, said.open);
          await page.waitForURL((url) => !url.pathname.includes(first));
          await says(
            "theirs.lhproj is open, but this browser could not remember the connection.",
            "Otwarto theirs.lhproj, ale ta przeglądarka nie zapamiętała połączenia z plikiem.",
            "connection-not-kept");
          await set("__refuse", null);

          // The project of this tab is moved to the trash in another one.
          await page.goto(`${app.base}/p/${first}`);
          await canvasOf(page).or(page.getByRole("application")).first().waitFor();
          await allow();
          await barState(page, "saved");
          const other = await context.newPage();
          await other.goto(`${app.base}/projects`);
          const more = locale === "en" ? "More actions: Messages" : "Więcej akcji: Messages";
          await other.getByRole("button", { name: more }).click();
          await other.getByRole("menuitem", { name: locale === "en" ? "Move to trash" : "Przenieś do kosza" }).click();
          await other.getByRole("dialog").getByRole("button", { name: locale === "en" ? "Move to trash" : "Przenieś do kosza" }).click();
          await other.getByRole("button", { name: more }).waitFor({ state: "detached" });
          await other.close();
          const untouched = await disk(page, "rescue.lhproj");
          await save(page);
          await says(
            "This project was deleted in another tab, so rescue.lhproj was not written.",
            "Ten projekt usunięto w innej karcie, więc nie zapisano do rescue.lhproj.",
            "project-gone");
          expect((await disk(page, "rescue.lhproj")).equals(untouched)).toBe(true);
        });
      });
    }
  }

  const TOUCH = {
    phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36" },
    tablet: { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36" },
  };
  for (const [device, options] of Object.entries(TOUCH)) {
    it(`Chromium on a ${device} that has the pickers: nothing of a file on the disk, Save as downloads`, { timeout: 180_000 }, async () => {
      if (app.engine !== "chromium") return;
      await inPage(options, async (page) => {
        await createBlank(page, app.base, "Touch");
        expect(await page.evaluate(() => "showSaveFilePicker" in window && "showOpenFilePicker" in window)).toBe(true);
        await page.keyboard.press("ControlOrMeta+K");
        await page.getByPlaceholder(/command|polece/i).fill("file");
        await expect(page.getByRole("option", { name: /Open file/ }).count()).resolves.toBe(0);
        await page.keyboard.press("Escape");
        const download = await downloadOf(page, () => palette(page, "Save as"));
        expect(download.name).toMatch(/\.lhproj$/);
        await expect(bar(page).count()).resolves.toBe(0);
        // A phone has the project's items in its one menu.
        await page.locator(device === "phone" ? ".lh-bar-more" : ".lh-bar-project").click();
        await page.getByRole("menuitem", { name: /Save as.*Downloads a copy/ }).waitFor({ timeout: 10_000 });
        await expect(page.getByRole("menuitem", { name: /Open file/ }).count()).resolves.toBe(0);
        await shot(page, `no-pickers-${device}-light-en`);
      });
    });
  }

  it("WebKit and Firefox: no pickers, Save as downloads a copy and nothing pretends to be connected", { timeout: 180_000 }, async () => {
    if (app.engine === "chromium") return;
    const context = await app.context();
    const page = await context.newPage();
    try {
      await createBlank(page, app.base, "No pickers");
      expect(await page.evaluate(() => "showSaveFilePicker" in window || "showOpenFilePicker" in window)).toBe(false);
      await draw(page, "r", [80, 80], [180, 160]);
      await saved(page);
      await expect(bar(page).count()).resolves.toBe(0);
      await page.keyboard.press("ControlOrMeta+K");
      await page.getByPlaceholder(/command|polece/i).fill("file");
      await expect(page.getByRole("option", { name: /Open file/ }).count()).resolves.toBe(0);
      await page.keyboard.press("Escape");
      const download = await downloadOf(page, () => palette(page, "Save as"));
      expect(download.name).toMatch(/\.lhproj$/);
      await expect(bar(page).count()).resolves.toBe(0);
      expect((await imported(download.bytes)).layers).toEqual(await layerNames(page));
      await page.locator(".lh-bar-project").click();
      await page.getByRole("menuitem", { name: /Save as.*Downloads a copy/ }).waitFor({ timeout: 10_000 });
      await expect(page.getByRole("menuitem", { name: /Open file/ }).count()).resolves.toBe(0);
      await shot(page, `no-pickers-${app.engine}-1440-light-en`);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
