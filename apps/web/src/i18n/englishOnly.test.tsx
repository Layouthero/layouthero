// While the language is English no Polish may reach a person: not on a screen, not in a new project and not in
// a file the app writes. A text reads as Polish when it has a Polish letter, or a word that the Polish catalog
// uses and the English one never does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, type Document } from "@layouthero/core";
import App from "../App.tsx";
import { START_FRAME_NAMES } from "../components/StarterTemplatePicker.tsx";
import { documentWithStartFrame, START_FRAMES } from "../kits/blankStart.ts";
import { exampleBrief } from "../kits/exampleBrief.ts";
import { EXAMPLE_KITS, instantiateStarterKit, starterKitAssetDrafts } from "../kits/starterKits.ts";
import { buildExportBundle } from "../export/exportBundle.ts";
import { readZip } from "../export/zip.ts";
import { resetPreferencesCacheForTests } from "../preferences.ts";
import { createBlankDocument, createCheckpointRepository, type LoadedAsset } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { en } from "./en.ts";
import { pl } from "./pl.ts";
import { resetLocaleCacheForTests, setLocale, translateNow } from "./index.ts";

const POLISH_LETTER = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
const wordsOf = (text: string): string[] => (text.replace(/\{[^}]*\}/g, " ").match(/\p{L}{3,}/gu) ?? []).map((word) => word.toLowerCase());
const englishWords = new Set(Object.values(en).flatMap(wordsOf));
/** Stands in web addresses, so also in the namespace of every SVG file. */
const OF_BOTH = new Set(["www"]);
const polishOnlyWords = new Set(Object.values(pl).flatMap(wordsOf).filter((word) => !englishWords.has(word) && !OF_BOTH.has(word)));

const readsAsPolish = (text: string): boolean => POLISH_LETTER.test(text) || wordsOf(text).some((word) => polishOnlyWords.has(word));
const polishIn = (texts: Iterable<string>): string[] =>
  [...new Set([...texts].filter(readsAsPolish).map((text) => (wordsOf(text).filter((word) => polishOnlyWords.has(word) || POLISH_LETTER.test(word)).join(",") + " | " + text).slice(0, 160)))];

const SAID_BY_ATTRIBUTES = ["aria-label", "aria-description", "aria-valuetext", "aria-roledescription", "title", "placeholder", "alt"];

/** Everything a person can read or hear on the page. A part marked `lang="pl"` is Polish on purpose. */
function shownTexts(): string[] {
  const texts = [document.title];
  for (const element of [document.body, ...document.body.querySelectorAll("*")]) {
    if (element.closest("script, style, [lang='pl']:not(html)")) continue;
    for (const child of element.childNodes) if (child.nodeType === 3) texts.push(child.textContent ?? "");
    for (const name of SAID_BY_ATTRIBUTES) texts.push(element.getAttribute(name) ?? "");
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) texts.push(element.value);
  }
  return texts.map((text) => text.trim()).filter(Boolean);
}

/** Every string a document or a plan holds. */
function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (value && typeof value === "object") return Object.values(value).flatMap(stringsIn);
  return [];
}

/** The names and the texts of a written file; of an archive, of everything inside. */
function writtenIn(path: string, bytes: Uint8Array): string[] {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return [path, ...readZip(bytes).flatMap((entry) => writtenIn(entry.path, entry.bytes))];
  if (/\.(png|jpe?g|webp|ttf|woff2?)$/i.test(path)) return [path];
  return [path, ...new TextDecoder().decode(bytes).split("\n")];
}

/** What New project makes: an empty page, a page with a first frame, and each example. */
function newProjects(): Array<{ name: string; document: Document; assets: LoadedAsset[]; brief: unknown }> {
  const blank = createBlankDocument({ title: "Blank" });
  if (!blank.ok) throw new Error(blank.error.message);
  const plain = (name: string, made: Document) => ({ name, document: made, assets: [], brief: null });
  return [
    plain("blank", blank.value),
    ...START_FRAMES.map((frame) => plain(frame.id, documentWithStartFrame("Start", frame.id, translateNow(START_FRAME_NAMES[frame.id])))),
    ...EXAMPLE_KITS.map((kit) => {
      const made = instantiateStarterKit(kit.id);
      return {
        name: kit.id,
        document: made,
        assets: starterKitAssetDrafts(kit.id).map((asset) => ({ ...asset, byteSize: asset.bytes.byteLength }) as LoadedAsset),
        brief: exampleBrief(kit.id, made.manifest.title, made, "en"),
      };
    }),
  ];
}

let env: MockIndexedDbEnvironment;

function repository() {
  return createCheckpointRepository({
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    tabId: `tab-${Math.random().toString(36).slice(2)}`,
  });
}

/** A project made from the first example, as New project stores it. */
async function storedExample(): Promise<{ projectId: string; pageId: string }> {
  const made = new DocumentStore({ document: instantiateStarterKit(EXAMPLE_KITS[0]!.id) }).getDocument();
  const stored = repository();
  const created = await stored.createProject({ title: made.manifest.title, initialDocument: made });
  if (!created.ok) throw new Error(created.error.message);
  await stored.close();
  return { projectId: created.value.projectId, pageId: made.manifest.pages[0]!.id.value };
}

/** The page at an address, once it has drawn its heading and stopped changing. */
async function open(path: string): Promise<void> {
  cleanup();
  window.history.pushState({}, "", path);
  render(<App />);
  await screen.findAllByRole("heading");
  await waitFor(() => expect(screen.queryByTestId("project-opening")).toBeNull());
  let before = "";
  await waitFor(
    () => {
      const now = document.body.textContent ?? "";
      const settled = now === before;
      before = now;
      expect(settled).toBe(true);
    },
    { interval: 250 },
  );
}

beforeEach(() => {
  env = new MockIndexedDbEnvironment();
  vi.stubGlobal("indexedDB", env.factory);
  window.localStorage.clear();
  resetPreferencesCacheForTests();
  setLocale("en");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  resetLocaleCacheForTests();
});

describe("no Polish while the language is English", () => {
  it("on the screens", async () => {
    const { projectId, pageId } = await storedExample();
    const project = `/p/${projectId}`;
    const found: Record<string, string[]> = {};
    for (const path of [
      "/projects",
      "/projects/new",
      `${project}/design/${pageId}`,
      `${project}/plan`,
      `${project}/play`,
      `${project}/explore`,
      `${project}/review`,
      `${project}/deliver`,
      "/settings/connections",
      "/settings/preferences",
      "/starter-materials",
      "/product",
      "/no-such-address",
    ]) {
      await open(path);
      const polish = polishIn(shownTexts());
      if (polish.length > 0) found[path.replace(project, "/p/:id").replace(pageId, ":page")] = polish;
    }
    expect(found).toEqual({});

    // The menus and the command palette of the editor.
    await open(`${project}/design/${pageId}`);
    for (const menu of [/^Project:/, /^View$/]) {
      const trigger = await screen.findByRole("button", { name: menu });
      const closed = shownTexts().length;
      trigger.focus();
      fireEvent.click(trigger);
      expect(shownTexts().length, `${menu} opens`).toBeGreaterThan(closed);
      expect(polishIn(shownTexts()), String(menu)).toEqual([]);
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    }
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    expect(screen.getAllByRole("option").length).toBeGreaterThan(10);
    expect(polishIn(shownTexts()), "command palette").toEqual([]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    // Names the editor makes up. A section is made of the selected frames.
    fireEvent.click((await screen.findAllByRole("treeitem"))[0]!);
    for (const name of ["New section", "New page"]) {
      const before = shownTexts().join("\n");
      fireEvent.click(await screen.findByRole("button", { name }));
      await waitFor(() => expect(shownTexts().join("\n"), name).not.toBe(before), { timeout: 5_000 });
      expect(polishIn(shownTexts()), name).toEqual([]);
    }
  }, 180_000);

  it("in a new project", () => {
    const found: Record<string, string[]> = {};
    for (const project of newProjects()) {
      const polish = polishIn(stringsIn([project.document, project.brief]));
      if (polish.length > 0) found[project.name] = polish;
    }
    expect(found).toEqual({});
  });

  it("in the files Deliver writes", async () => {
    const found: Record<string, string[]> = {};
    for (const project of newProjects()) {
      const built = await buildExportBundle(project.document, {
        listAssets: async () => ({ ok: true, value: { assets: project.assets, rejected: [] } }) as never,
        loadBrief: async () => ({ ok: true, value: project.brief ? { brief: project.brief } : null }) as never,
      });
      if (!built.ok) throw new Error(`${project.name}: ${built.error}`);
      const texts = built.value.files.flatMap((file) => writtenIn(file.path, file.bytes ?? new TextEncoder().encode(file.text ?? "")));
      const polish = polishIn(texts);
      if (polish.length > 0) found[project.name] = polish.slice(0, 20);
    }
    expect(found).toEqual({});
  }, 180_000);

  it("and the same reading finds the Polish interface", async () => {
    setLocale("pl");
    await open("/projects");
    expect(polishIn(shownTexts()).length).toBeGreaterThan(3);
  });
});
