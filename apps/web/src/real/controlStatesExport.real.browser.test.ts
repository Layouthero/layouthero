/**
 * @vitest-environment node
 *
 * V5-F06 (0.3.8): what an export shows for a hovered, focused, pressed or disabled control is, pixel for pixel,
 * what an export of the same page with that member placed shows. A page with two sizes of a button, a card with a
 * chip in it, a variable with a mode and a dark artwork theme. `LH_ENGINE=firefox` or `webkit` for another
 * browser; `LH_TAILWIND=<folder with tailwindcss installed>` also builds and compares the Tailwind export.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DocumentStore, FORMAT_VERSION, PINNED_FONT_ID, createOwnerActor, iconDrawingOf, iconLayer, lucideSet, parseId,
  type Component, type Document, type Node, type Operation, type Token,
} from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind, reactRootComponentNames } from "@layouthero/export";
import { ENGINE } from "../test/realApp.ts";

const TAILWIND = process.env.LH_TAILWIND;
const OUT = process.env.V5F06_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/038-control-states") : null;

const node = (id: string, parent: string | null, children: string[], more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null, children: children.map((child) => parseId(child)),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [2000, 2000], paint: { kind: "none" }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...more,
});
const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotation: 0 });
const solid = (r: number, g: number, b: number) => ({ kind: "solid" as const, r, g, b, a: 255 });
const words = (id: string, parent: string, characters: string, geometry: Node["geometry"]): Node =>
  node(id, parent, [], { kind: "text", name: "Label", text: { characters, font_size: 14, font_id: PINNED_FONT_ID }, paint: solid(255, 255, 255), geometry });
const component = (id: string, nodes: Node[]): Component => ({ id: parseId(id), name: id, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [] });

const arrow = (() => {
  const set = lucideSet({
    set: "lucide", version: "1.96.0", license: "ISC", grid: 24, line: 2, tags: [], derived: { license: "ISC AND MIT", names: ["arrow"] },
    icons: { arrow: ["M5 12H19M13 6L19 12L13 18", []] },
  });
  const drawing = iconDrawingOf(set, "arrow");
  if (typeof drawing === "string") throw new Error(drawing);
  return drawing;
})();

const STATES = ["Default", "Hover", "Focus", "Down", "Off"] as const;
type Value = (typeof STATES)[number];
const SIZES = { Small: [130, 40], Large: [200, 56] } as const;
const SAID: Record<Value, string> = { Default: "Buy", Hover: "Buy now", Focus: "Buy", Down: "Buying", Off: "Sold out" };

/** The hover look is wider than the others. */
const widthOf = (value: Value, size: keyof typeof SIZES): number => SIZES[size][0] + (value === "Hover" ? 12 : 0);

function button(value: Value, size: keyof typeof SIZES): Component {
  const id = `${value}-${size}`.toLowerCase();
  const [width, height] = SIZES[size];
  const wide = widthOf(value, size);
  const icon = value === "Hover" ? [iconLayer({ drawing: arrow, x: width - 20, y: (height - 16) / 2, size: 16, id: parseId(`${id}-icon`), parent_id: parseId(`${id}-root`), color: { r: 255, g: 255, b: 255, a: 255 } })] : [];
  const paint = { Default: solid(1, 1, 1), Hover: solid(20, 90, 220), Focus: solid(20, 60, 160), Down: solid(10, 30, 90), Off: solid(120, 120, 120) }[value];
  return component(id, [
    node(`${id}-root`, null, [`${id}-label`, ...icon.map((item) => item.id.value)], {
      name: "Root", semantic_role: "button", geometry: at(0, 0, wide, height), paint,
      ...(value === "Default" ? { token_bindings: { fill: parseId("accent") } } : {}),
      surface: {
        corners: { radii: [8, 8, 8, 8], smooth: 0, proportion_lock: false },
        ...(value === "Hover" ? { shadows: [{ id: "s", visible: true, kind: "outer" as const, blur: 8, spread: 0, offset_x: 0, offset_y: 4, color: { r: 0, g: 0, b: 0, a: 160 } }] } : {}),
        ...(value === "Focus" ? { strokes: [{ id: "f", visible: true, thickness: 3, align: "outer" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: { r: 250, g: 160, b: 0, a: 255 } }] } : {}),
      },
    }),
    words(`${id}-label`, `${id}-root`, SAID[value], at(12, (height - 20) / 2, 90, 20)),
    ...icon,
  ]);
}

const CHIP = ["Rest", "Over", "Ring"] as const;
const chip = (value: (typeof CHIP)[number]): Component => {
  const id = value.toLowerCase();
  return component(id, [
    node(`${id}-root`, null, [`${id}-label`], {
      name: "Root", semantic_role: "button", geometry: at(0, 0, 70, 28), paint: { Rest: solid(60, 60, 60), Over: solid(0, 130, 80), Ring: solid(130, 0, 130) }[value],
    }),
    words(`${id}-label`, `${id}-root`, { Rest: "Tag", Over: "Add", Ring: "Tag" }[value], at(8, 4, 60, 20)),
  ]);
};

const CARD = ["Plain", "Lifted", "Framed"] as const;
const card = (value: (typeof CARD)[number]): Component => {
  const id = value.toLowerCase();
  return component(id, [
    node(`${id}-root`, null, [`${id}-chip`], {
      name: "Root", semantic_role: "link", geometry: at(0, 0, 220, 90), paint: { Plain: solid(40, 40, 70), Lifted: solid(70, 40, 40), Framed: solid(40, 70, 40) }[value],
    }),
    node(`${id}-chip`, `${id}-root`, [], { kind: "instance", name: "Chip", component_ref: parseId("rest"), geometry: at(20, 30, 70, 28) }),
  ]);
};

/** The instances of the page: what each stands on, and what the chip inside the card stands on. */
interface Placed {
  small: Value;
  large: Value;
  /** A second small button, which shares the rules of the first. */
  twin: Value;
  card: (typeof CARD)[number];
  chip: (typeof CHIP)[number];
}
const AT_REST: Placed = { small: "Default", large: "Default", twin: "Default", card: "Plain", chip: "Rest" };

function design(placed: Placed): Document {
  const accent: Token = {
    id: parseId("accent"), name: "accent", kind: { kind: "color" }, value: { r: 90, g: 20, b: 20, a: 255 }, alias: null,
    collection: parseId("brand"), mode_values: { south: { value: { r: 180, g: 30, b: 30, a: 255 } } },
  } as Token;
  const components = [
    ...(["Small", "Large"] as const).flatMap((size) => STATES.map((value) => button(value, size))),
    ...CHIP.map(chip),
    ...CARD.map(card),
  ];
  // The chip of the card as this picture wants it.
  for (const item of components) {
    for (const layer of item.nodes) if (layer.component_ref) layer.component_ref = parseId(placed.chip.toLowerCase());
  }
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "Controls",
      created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z", artwork_theme: "dark",
      pages: [{ id: parseId("pg"), name: "P", nodes: [
        node("screen", null, ["small", "large", "twin", "card"], { geometry: at(0, 0, 480, 260), paint: solid(245, 245, 245) }),
        node("small", "screen", [], { kind: "instance", component_ref: parseId(`${placed.small}-small`.toLowerCase()), geometry: at(20, 20, widthOf(placed.small, "Small"), SIZES.Small[1]) }),
        node("large", "screen", [], { kind: "instance", component_ref: parseId(`${placed.large}-large`.toLowerCase()), geometry: at(220, 20, widthOf(placed.large, "Large"), SIZES.Large[1]) }),
        node("twin", "screen", [], { kind: "instance", component_ref: parseId(`${placed.twin}-small`.toLowerCase()), geometry: at(20, 68, widthOf(placed.twin, "Small"), SIZES.Small[1]) }),
        node("card", "screen", [], { kind: "instance", component_ref: parseId(placed.card.toLowerCase()), geometry: at(20, 120, 220, 90) }),
      ], ordered_root_ids: [parseId("screen")], modes: { brand: "south" } }],
      active_branch: null, revision: 1,
    },
    token_collections: [{ id: parseId("brand"), name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }] }],
    tokens: [accent], components,
  } as unknown as Document;
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner") });
  const set = (id: string, axes: Array<{ name: string; values: string[]; states?: object }>, members: Array<[string, string[]]>): Operation =>
    ({ kind: "CreateComponentSet", set: { id: parseId(id), name: id, axes, members: members.map(([item, values]) => ({ component_id: parseId(item), values })) } }) as Operation;
  const result = store.applyBatch({
    expected_revision: store.getRevision(),
    operations: [
      set("Button", [{ name: "State", values: [...STATES], states: { hover: "Hover", focus: "Focus", pressed: "Down", disabled: "Off" } }, { name: "Size", values: ["Small", "Large"] }],
        (["Small", "Large"] as const).flatMap((size) => STATES.map((value): [string, string[]] => [`${value}-${size}`.toLowerCase(), [value, size]]))),
      set("Chip", [{ name: "State", values: [...CHIP], states: { hover: "Over", focus: "Ring" } }], CHIP.map((value) => [value.toLowerCase(), [value]])),
      set("Card", [{ name: "State", values: [...CARD], states: { hover: "Lifted", focus: "Framed" } }], CARD.map((value) => [value.toLowerCase(), [value]])),
    ],
  });
  if (!result.ok) throw new Error(result.error.message);
  return store.getDocument() as Document;
}

type Format = "html" | "react" | "tailwind";

/** The export of a document as one page a browser opens. */
function written(format: Format, document: Document): string {
  const read = (files: Array<{ path: string; content: string }>, end: string) => files.filter((file) => file.path.endsWith(end)).map((file) => file.content).join("\n");
  if (format === "react") {
    const { files } = exportReact(document, { format: "react" });
    const code = read(files, ".tsx").replace(/^import .*$/gm, "").replace(/^export const TokenContext.*$/gm, "").replace(/^export const /gm, "const ");
    const roots = new Function("React", `${code}\nreturn [${reactRootComponentNames(document).join(", ")}];`)(React) as React.FC[];
    return `<!doctype html><style>body{margin:0}${read(files, ".css")}</style>${roots.map((Root) => renderToStaticMarkup(React.createElement(Root))).join("")}`;
  }
  if (format === "html") {
    const { files } = exportHtml(document, { format: "html" });
    return read(files, ".html").replace(/<link rel="stylesheet"[^>]*>/g, "").replace("</head>", `<style>${read(files, ".css")}</style></head>`);
  }
  const { files } = exportTailwind(document);
  const folder = fs.mkdtempSync(path.join(TAILWIND!, "page-"));
  try {
    for (const file of files) if (!file.path.includes("/")) fs.writeFileSync(path.join(folder, file.path), file.content);
    execFileSync(path.join(TAILWIND!, "node_modules/.bin/tailwindcss"), ["-i", "tailwind.css", "-o", "styles.css"], { cwd: folder, stdio: "pipe" });
    return read(files, "index.html").replace(/<link rel="stylesheet"[^>]*>/g, "").replace("</head>", `<style>${fs.readFileSync(path.join(folder, "styles.css"), "utf8")}</style></head>`);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

let browser: Browser;
beforeAll(async () => {
  browser = await { chromium, firefox, webkit }[ENGINE].launch({ headless: true });
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

const tab = (page: Page) => page.keyboard.press(ENGINE === "webkit" ? "Alt+Tab" : "Tab");

/** What a visitor does to a control, and the members the page then has to look like. */
interface Step {
  name: string;
  act: (page: Page) => Promise<unknown>;
  shows: Partial<Placed>;
}
const box = async (page: Page, id: string) => (await page.locator(`.lh-id-${id}`).boundingBox())!;
/** Near the left edge, where neither a look that grows nor the chip is. */
const over = async (page: Page, id: string) => {
  const area = await box(page, id);
  await page.mouse.move(area.x + 6, area.y + area.height - 6);
};
const overChip = async (page: Page) => {
  const area = (await page.locator(".lh-id-card [role=button]").boundingBox())!;
  await page.mouse.move(area.x + 5, area.y + 5);
};
const focusOn = async (page: Page, selector: string) => {
  for (let left = 8; left > 0; left -= 1) {
    await tab(page);
    if (await page.evaluate((found) => document.activeElement?.matches(found) ?? false, selector)) return;
  }
  throw new Error(`the keys never reach ${selector}`);
};
const disable = (page: Page, id: string) => page.locator(`.lh-id-${id}`).evaluate((element) => element.setAttribute("disabled", ""));

const STEPS: Step[] = [
  { name: "rest", act: async () => {}, shows: {} },
  ...(["small", "large", "twin"] as const).flatMap((id): Step[] => [
    { name: `${id} hovered`, act: (page) => over(page, id), shows: { [id]: "Hover" } },
    { name: `${id} focused`, act: (page) => focusOn(page, `.lh-id-${id}`), shows: { [id]: "Focus" } },
    { name: `${id} focused and hovered`, act: async (page) => { await focusOn(page, `.lh-id-${id}`); await over(page, id); }, shows: { [id]: "Focus" } },
    { name: `${id} pressed`, act: async (page) => { await over(page, id); await page.mouse.down(); }, shows: { [id]: "Down" } },
    { name: `${id} disabled, hovered`, act: async (page) => { await disable(page, id); await over(page, id); }, shows: { [id]: "Off" } },
  ]),
  { name: "card hovered", act: (page) => over(page, "card"), shows: { card: "Lifted" } },
  { name: "card focused", act: (page) => focusOn(page, ".lh-id-card"), shows: { card: "Framed" } },
  { name: "chip hovered inside the card", act: overChip, shows: { card: "Lifted", chip: "Over" } },
  { name: "chip focused", act: (page) => focusOn(page, ".lh-id-card [role=button]"), shows: { chip: "Ring" } },
  // The same order where neither has a disabled look.
  { name: "card focused and hovered", act: async (page) => { await focusOn(page, ".lh-id-card"); await over(page, "card"); }, shows: { card: "Framed" } },
  { name: "chip focused and hovered", act: async (page) => { await focusOn(page, ".lh-id-card [role=button]"); await overChip(page); }, shows: { card: "Lifted", chip: "Ring" } },
];

const FORMATS: Format[] = ["html", "react", ...(TAILWIND ? (["tailwind"] as const) : [])];

describe.each(FORMATS)(`the looks of an exported page (${ENGINE}), %s`, (format) => {
  const pictures = new Map<string, Buffer>();
  const open = async (document: Document) => {
    const page = await browser.newPage({ viewport: { width: 500, height: 280 } });
    await page.setContent(written(format, document));
    await page.mouse.move(498, 278);
    return page;
  };
  /** The page with these members placed, as nobody touches it. */
  const placed = async (shows: Partial<Placed>) => {
    const whole = { ...AT_REST, ...shows };
    const key = JSON.stringify(whole);
    let picture = pictures.get(key);
    if (!picture) {
      const page = await open(design(whole));
      pictures.set(key, (picture = await page.screenshot()));
      await page.close();
    }
    return picture;
  };

  it.each(STEPS)("$name", async ({ name, act, shows }) => {
    const page = await open(design(AT_REST));
    await act(page);
    const shown = await page.screenshot();
    await page.close();
    const expected = await placed(shows);
    if (OUT && format === "html" && ENGINE === "chromium" && /small/.test(name)) fs.writeFileSync(path.join(OUT, `export-${name.replace(/\W+/g, "-")}.png`), shown);
    if (!shown.equals(expected)) {
      const stem = path.join("/tmp", `lh038-${ENGINE}-${format}-${name.replace(/\W+/g, "-")}`);
      fs.writeFileSync(`${stem}-shown.png`, shown);
      fs.writeFileSync(`${stem}-placed.png`, expected);
    }
    expect(shown.equals(expected), "the same pixels as the member placed").toBe(true);
    // A comparison of two pictures that never differ would prove nothing.
    if (name !== "rest") expect(shown.equals(await placed({})), "differs from the page at rest").toBe(false);
  }, 120_000);
});
