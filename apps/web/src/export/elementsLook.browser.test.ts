/**
 * @vitest-environment node
 *
 * V5-W03 (export.elements.1): tags must not change how an exported page looks. One page with every tag, in free
 * places and in automatic layouts, is exported with its tags and without them, and the two are compared pixel by
 * pixel. LH_ENGINE=firefox or webkit runs it there. `LH_SHOTS=<dir>` keeps the pictures.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright";
import { CONTAINER_TAGS, TEXT_TAGS, parseId, type Document, type ElementSettings, type Node } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";

const ENGINE = (process.env.LH_ENGINE ?? "chromium") as "chromium" | "firefox" | "webkit";
const SHOTS = process.env.LH_SHOTS;
let browser: Browser | null = null;
let page: Page | null = null;

beforeAll(async () => {
  browser = await { chromium, firefox, webkit }[ENGINE].launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

const INK = { kind: "solid" as const, r: 20, g: 20, b: 30, a: 255 };
const PALE = { kind: "solid" as const, r: 232, g: 236, b: 246, a: 255 };
const NONE = { kind: "none" as const };

interface Spec {
  id: string;
  kind?: Node["kind"];
  box: [number, number, number, number];
  tag?: ElementSettings;
  words?: string;
  over?: Partial<Node>;
  in?: Spec[];
}

function documentOf(roots: Spec[], tagged: boolean): Document {
  const nodes: Node[] = [];
  const add = (spec: Spec, parent: string | null): void => {
    nodes.push({
      id: parseId(spec.id), kind: spec.kind ?? (spec.words === undefined ? "frame" : "text"), name: spec.id, parent_id: parent ? parseId(parent) : null,
      children: (spec.in ?? []).map((child) => parseId(child.id)), visible: true, locked: false,
      geometry: { x: spec.box[0], y: spec.box[1], width: spec.box[2], height: spec.box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
      min: [0, 0], max: [10000, 10000], paint: spec.words === undefined ? PALE : INK, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
      ...(spec.words === undefined ? {} : { text: { characters: spec.words, font_id: "inter-regular-4.0", font_size: 16 } }),
      ...(tagged && spec.tag ? { element: spec.tag } : {}),
      ...spec.over,
    } as Node);
    for (const child of spec.in ?? []) add(child, spec.id);
  };
  for (const root of roots) add(root, null);
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "p", nodes, ordered_root_ids: roots.map((root) => parseId(root.id)) }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const row = { kind: "row" as const, gap: 8, padding: { top: 6, right: 6, bottom: 6, left: 6 }, align: "start" as const };
const column = { ...row, kind: "column" as const };
const words = "Two lines of words\nfor this layer";

/** Every text tag twice: in a free place and as a child of a column, where it takes its own height. */
function texts(): Spec[] {
  const tags = TEXT_TAGS.filter((tag) => tag !== "li");
  return [
    { id: "free", box: [0, 0, 400, tags.length * 60], in: tags.map((tag, at) => ({ id: `free-${tag}`, box: [8, at * 60 + 4, 180, 52], words, tag: { tag } })) },
    {
      id: "flow", box: [410, 0, 200, tags.length * 60], over: { layout: column, size_mode: ["fixed", "hug"] },
      in: tags.map((tag) => ({ id: `flow-${tag}`, box: [0, 0, 180, 44], words, over: { size_mode: ["fill", "hug"] }, tag: { tag } })),
    },
    {
      id: "inline", box: [620, 0, 170, 400], over: { layout: column },
      in: tags.map((tag) => ({ id: `hug-${tag}`, box: [0, 0, 100, 20], words: tag, over: { size_mode: ["hug", "hug"] }, tag: { tag } })),
    },
  ];
}

/** Every container tag as a free box with a child in a corner, and as a row that lays two texts out. */
function containers(): Spec[] {
  const tags = CONTAINER_TAGS.filter((tag) => tag !== "li" && tag !== "ul" && tag !== "ol");
  const lists = (["ul", "ol"] as const).map((tag, at): Spec => ({
    id: tag, box: [0, at * 110, 190, 100], over: { layout: column }, tag: { tag },
    in: [
      { id: `${tag}-one`, box: [0, 0, 170, 20], words: "First item" },
      { id: `${tag}-two`, box: [0, 0, 170, 20], words: "Second item", tag: { tag: "li" } },
    ],
  }));
  return [
    {
      id: "boxes", box: [0, 0, 190, tags.length * 70],
      in: tags.map((tag, at) => ({ id: `box-${tag}`, box: [6, at * 70 + 4, 170, 62], tag: { tag }, in: [{ id: `box-${tag}-t`, box: [4, 4, 120, 20], words: `In ${tag}` }] })),
    },
    {
      id: "rows", box: [200, 0, 260, tags.length * 50], over: { layout: column, size_mode: ["fixed", "hug"] },
      in: tags.map((tag) => ({
        id: `row-${tag}`, box: [0, 0, 240, 36], over: { layout: row, size_mode: ["fill", "hug"] }, tag: { tag },
        in: [
          { id: `row-${tag}-a`, box: [0, 0, 80, 20], words: tag, over: { size_mode: ["hug", "hug"] } },
          { id: `row-${tag}-b`, box: [0, 0, 80, 20], words: "after", over: { size_mode: ["hug", "hug"] } },
        ],
      })),
    },
    { id: "lists", box: [470, 0, 200, 230], in: lists },
    // A list that cannot be kept, a button in a link, a form in a form: written as boxes.
    {
      id: "refused", box: [680, 0, 120, 300], over: { paint: NONE },
      in: [
        { id: "broken", box: [0, 0, 110, 80], tag: { tag: "ul" }, over: { layout: column }, in: [{ id: "broken-nav", box: [0, 0, 90, 30], tag: { tag: "nav" } }, { id: "broken-text", box: [0, 0, 90, 20], words: "Text" }] },
        { id: "outer-a", box: [0, 90, 110, 80], tag: { tag: "a" }, in: [{ id: "inner-button", box: [8, 8, 90, 30], words: "Inside", tag: { tag: "button" } }] },
        { id: "outer-form", box: [0, 180, 110, 90], tag: { tag: "form" }, in: [{ id: "inner-form", box: [8, 8, 90, 60], tag: { tag: "form" }, in: [{ id: "send", box: [4, 4, 70, 30], words: "Send", tag: { tag: "button", submit: true } }] }] },
      ],
    },
  ];
}

async function picture(roots: Spec[], tagged: boolean, name: string) {
  const html = exportHtml(documentOf(roots, tagged), { format: "html" }).files.find((file) => file.path.endsWith(".html"))!.content;
  await page!.setContent(html);
  const png = await page!.screenshot({ fullPage: true });
  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
    fs.writeFileSync(path.join(SHOTS, `${ENGINE}-${name}-${tagged ? "tagged" : "plain"}.png`), png);
  }
  // Where every layer stands, to name the ones that moved.
  const places = await page!.locator("[class*='lh-']").evaluateAll((elements) =>
    elements.map((element) => {
      const box = element.getBoundingClientRect();
      return `${[...element.classList].find((item) => item.startsWith("lh-"))} ${element.tagName.toLowerCase()} ${[box.x, box.y, box.width, box.height].map(Math.round).join(",")}`;
    }),
  );
  return { html, png, places };
}

describe(`an exported page with tags and without them, ${ENGINE}`, () => {
  it.each([["texts", texts], ["containers", containers]] as const)("looks the same: %s", async (name, roots) => {
    const tagged = await picture(roots(), true, name);
    const plain = await picture(roots(), false, name);
    // The comparison would say nothing if the tags were not written.
    expect(tagged.html).toMatch(name === "texts" ? /<h1[ >]/ : /<nav[ >]/);
    expect(plain.html).not.toMatch(name === "texts" ? /<h1[ >]/ : /<nav[ >]/);
    const bare = (places: string[]) => places.map((line) => line.replace(/^(\S+) \S+ /, "$1 "));
    expect(bare(tagged.places)).toEqual(bare(plain.places));
    // One engine draws the same pixels the same way, so the two files are the same to the byte.
    expect(tagged.png.equals(plain.png), "the pictures differ; LH_SHOTS=<dir> keeps them").toBe(true);
  }, 180_000);
});
