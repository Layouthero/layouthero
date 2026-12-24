// AI17 / M9-02.01: `layouthero code compare` in a real Chromium, on own example pages and a loopback server.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { cssClassName, exportHtml } from "@layouthero/export";
import { main } from "./index";
import { decodePng, encodePng } from "./png";

// Real browsers, a compiler or many drawn pictures: on a busy machine more than the default 5 s.
vi.setConfig({ testTimeout: 60_000 });

const here = path.dirname(fileURLToPath(import.meta.url));
const shop = path.join(here, "../fixtures/shop");
const inter = path.join(here, "../../../benchmarks/native/text/fonts/Inter-Regular.ttf");

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-compare-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const node = (id: string, over: Partial<Node>): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 48, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10_000, 10_000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});
const pad = (size: number) => ({ top: size, right: size, bottom: size, left: size });
const text = (characters: string, font_size: number) => ({ characters, font_size, font_id: "inter-regular-4.0" });

function design(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "Offer", active_branch: null, revision: 7,
      created_at: "2026-12-22T00:00:00.000Z", updated_at: "2026-12-22T00:00:00.000Z",
      pages: [{
        id: parseId("page-1"), name: "Home", ordered_root_ids: [parseId("root")],
        nodes: [
          node("root", { name: "Page", children: [parseId("hero"), parseId("buy")], size_mode: ["fixed", "hug"], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, layout: { kind: "column", gap: 16, padding: pad(24), align: "start" } }),
          node("hero", { name: "Hero", parent_id: parseId("root"), children: [parseId("title")], size_mode: ["fill", "hug"], paint: { kind: "solid", r: 230, g: 236, b: 255, a: 255 }, layout: { kind: "column", gap: 8, padding: pad(32), align: "start" } }),
          node("title", { name: "Title", kind: "text", parent_id: parseId("hero"), size_mode: ["hug", "hug"], paint: { kind: "solid", r: 10, g: 10, b: 30, a: 255 }, text: text("Chairs made to last", 32) }),
          node("buy", { name: "Buy", kind: "instance", parent_id: parseId("root"), component_ref: parseId("cmp-button") }),
        ],
      }],
    },
    tokens: [],
    components: [{
      id: parseId("cmp-button"), name: "Button", root_node_id: parseId("tpl"), overrides_whitelist: [],
      nodes: [node("tpl", { paint: { kind: "solid", r: 39, g: 71, b: 217, a: 255 } })],
    }],
  } as unknown as Document;
}

async function compare(...args: string[]): Promise<{ code: number; out: string; report: any }> {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line) => void lines.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
  const out = path.join(dir, `result-${lines.length}-${Math.random()}`);
  const code = await main(["code", "compare", ...args, "--out", out]);
  return { code, out: lines.join("\n"), report: fs.existsSync(out) ? JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8")) : null };
}

/** The design's own export as a site with its font, plus extra CSS: an implementation that is right unless `css` breaks it. */
function site(css: string, font = "Inter.ttf"): string {
  const folder = path.join(dir, `site-${Math.random()}`);
  fs.mkdirSync(folder);
  fs.copyFileSync(inter, path.join(folder, "Inter.ttf"));
  const html = exportHtml(design(), { format: "html", width: 768 }).files[0]!.content;
  const root = `.${cssClassName(design().manifest.pages[0]!.nodes[0]!)}`;
  fs.writeFileSync(path.join(folder, "index.html"), html.replace("</head>", `<style>@font-face{font-family:Inter;src:url("${font}")} ${root}{width:100vw} ${css}</style></head>`));
  return folder;
}

const designFile = (): string => {
  const file = path.join(dir, "design.json");
  fs.writeFileSync(file, JSON.stringify(design()));
  return file;
};

describe("AI17 implementation check", () => {
  it("names width and component for an 8 px shift that exists only at 768", async () => {
    const shifted = site(`@media (width: 768px) { .${cssClassName({ id: parseId("buy") } as Node)} { margin-top: 8px !important } }`);
    const { code, report, out } = await compare(designFile(), "--dir", shifted, "--widths", "390,768,1440", "--revision", "7");
    expect(code).toBe(2);
    expect(report).toMatchObject({ status: "different", design: { revision: 7 }, requests_refused: [], layers_not_found: [], scripts_run: false });
    expect(report.spacing).toEqual([expect.objectContaining({ width: 768, component: "Button", layer: "Buy", measure: "space before", design_px: 16, implementation_px: 24, difference_px: 8 })]);
    expect(report.pixels.results.map((result: any) => [result.width, result.status])).toEqual([[390, "match"], [768, "diff"], [1440, "match"]]);
    expect(report.pixels.summary.differing_components.map((item: any) => `${item.width} ${item.component_id}`)).toContain("768 Button");
    expect(out).toContain("| 768 px | Button | Buy |");
  });

  it("is unreliable, never a match, when the page's font or an animation is not ready", async () => {
    const noFont = await compare(designFile(), "--dir", site("", "gone.ttf"), "--widths", "768");
    expect(noFont.code).toBe(2);
    expect(noFont.report.status).toBe("unreliable");
    expect(noFont.report.pixels.results[0]).toMatchObject({ reliable: false, diff: null, unreliability_reasons: [{ code: "FONT_UNAVAILABLE", font_id: "inter-regular-4.0" }] });
    const spin = await compare(designFile(), "--dir", site("@keyframes spin { to { transform: rotate(1turn) } } .lh-document::after { content: ''; position: absolute; width: 9px; height: 5px; background: red; animation: spin 1s linear infinite }"), "--widths", "768");
    expect(spin.report.pixels.results[0].unreliability_reasons).toEqual([expect.objectContaining({ code: "ANIMATIONS_NOT_SETTLED", pending: ["spin"] })]);
  });

  it("waits for a short animation and refuses another revision", async () => {
    const fade = site("@keyframes in { from { opacity: 0; transform: translateY(40px) } } .lh-document { animation: in 700ms }");
    expect((await compare(designFile(), "--dir", fade, "--widths", "768")).report.status).toBe("match");
    const other = await compare(designFile(), "--dir", fade, "--revision", "6");
    expect(other).toMatchObject({ code: 1, report: null, out: expect.stringContaining("PINNED_REVISION_MISMATCH") });
  });
});

describe("M9-02.01 design next to a website", () => {
  let server: http.Server;
  let other: http.Server;
  let origin: string;
  let otherOrigin: string;
  let css: string;
  const asked: string[] = [];
  const otherAsked: string[] = [];
  const headers: http.IncomingHttpHeaders[] = [];
  beforeAll(async () => {
    const listen = async (handler: http.RequestListener): Promise<[http.Server, string]> => {
      const made = http.createServer(handler);
      await new Promise<void>((resolve) => made.listen(0, "127.0.0.1", resolve));
      return [made, `http://127.0.0.1:${(made.address() as AddressInfo).port}`];
    };
    [other, otherOrigin] = await listen((req, res) => {
      otherAsked.push(req.url!);
      res.end("body { padding: 99px }");
    });
    [server, origin] = await listen((req, res) => {
      asked.push(req.url!);
      headers.push(req.headers);
      if (req.url === "/away") return void res.writeHead(302, { location: `${otherOrigin}/` }).end();
      if (req.url === "/css/shop.css") return void res.writeHead(200, { "content-type": "text/css", "set-cookie": "id=1" }).end(css);
      if (req.url !== "/") return void res.writeHead(404).end();
      const html = fs.readFileSync(path.join(shop, "index.html"), "utf8").replace("</head>", `<link rel="stylesheet" href="${otherOrigin}/x.css"></head>`);
      res.writeHead(200, { "content-type": "text/html" }).end(html);
    });
  });
  afterAll(async () => {
    for (const item of [server, other]) await new Promise((resolve) => item.close(resolve));
  });

  it("reports element, width and difference when the page's spacing changes by 8 px", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const imported = path.join(dir, "import");
    expect(await main(["code", "import", path.join(shop, "index.html"), "--out", imported, "--width", "960"])).toBe(0);
    const original = fs.readFileSync(path.join(shop, "css/shop.css"), "utf8");
    const args = [path.join(imported, "page.lhproj"), "--url", `${origin}/`, "--allow", origin, "--map", path.join(imported, "source-map.json"), "--widths", "960,1200"];
    css = original;
    const same = await compare(...args);
    css = original.replace("gap: 16px; padding: 32px", "gap: 24px; padding: 32px");
    const changed = await compare(...args);
    // The import left out the picture and the button's own border, and the report says so in both runs.
    // The 8 px add these rows at both widths, and nothing for what only moved along.
    const rows = (report: any): string[] => report.spacing.map((row: any) => `${row.width} ${row.component} ${row.element.split(">").pop()} ${row.measure} ${row.design_px} -> ${row.implementation_px} (${row.difference_px})`);
    expect(same.report.spacing).toContainEqual(expect.objectContaining({ element: "html:1>body:1>main.offer:2", measure: "space after" }));
    expect(rows(changed.report).filter((row) => !rows(same.report).includes(row))).toEqual([960, 1200].flatMap((width) => [
      `${width} Offer p.lead:2 space before 16 -> 24 (8)`,
      `${width} Offer button.buy:3 space before 16 -> 24 (8)`,
      // After the button comes the picture, which the design does not have: its gap grew as well.
      `${width} Offer main.offer:2 space after 40 -> 82 (42)`,
    ]));
    expect(changed.code).toBe(2);
    // The other origin was named by the page, not by the person.
    expect(changed.report.requests_refused).toEqual(expect.arrayContaining([otherOrigin, "https://cdn.example.com"]));
    expect(otherAsked).toEqual([]);
    expect(headers.every((item) => !item.cookie && !item.referer && item["user-agent"] === "design-comparison")).toBe(true);
  });

  it("refuses an address outside the consent before any request, also after a redirect", async () => {
    asked.length = 0;
    const file = designFile();
    const outside = await compare(file, "--url", `${origin}/`, "--allow", otherOrigin);
    expect(outside).toMatchObject({ code: 1, report: null, out: expect.stringContaining("OUTSIDE_CONSENT") });
    expect((await compare(file, "--url", `${origin}/`)).out).toContain("OUTSIDE_CONSENT");
    expect((await compare(file, "--url", "file:///etc/hosts", "--allow", "null")).out).toContain("UNSUPPORTED_SCHEME");
    expect(asked).toEqual([]);
    expect((await compare(file, "--url", `${origin}/away`, "--allow", origin)).out).toContain("OUTSIDE_CONSENT");
    expect(asked).toEqual(["/away"]);
    expect(otherAsked).toEqual([]);
  });
});

it("PNG round trip keeps every pixel, and a damaged file is refused", () => {
  const rgba = Uint8Array.from({ length: 7 * 5 * 4 }, (_, index) => (index * 37) % 256);
  const png = encodePng({ width: 7, height: 5, rgba });
  expect(decodePng(png)).toEqual({ width: 7, height: 5, rgba });
  expect(() => decodePng(png.slice(0, 40))).toThrow();
});
