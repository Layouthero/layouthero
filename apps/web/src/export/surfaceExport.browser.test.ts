/**
 * @vitest-environment node
 * D09: the HTML export of node.surface rendered in real headless Chromium. Checks computed
 * styles and that a diagonal gradient paints the same colours as the engine's sampleGradient.
 * Skips with a reason when Chromium cannot launch. Network is blocked and counted (must stay 0).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, sampleGradient, type Document, type Node, type NodeSurface } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { chromium, type Browser, type Page } from "playwright";

let browser: Browser | null = null;
let page: Page | null = null;
let skipReason = "";
let blockedRequests = 0;

beforeAll(async () => {
  try {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 600, height: 400 } });
    await page.route("**/*", (route) => {
      blockedRequests += 1;
      return route.abort();
    });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

function node(id: string, surface: NodeSurface, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 20, y: 20, width: 200, height: 100, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: null,
    surface, ...over,
  } as Node;
}

function exportDoc(nodes: Node[]) {
  const doc = {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
  return exportHtml(doc, { format: "html" });
}

const red = { r: 255, g: 0, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 255 };

describe("surface export in Chromium", () => {
  it("renders shadows, blur, blend, corners and layered fills with the expected computed styles", async (ctx) => {
    if (!page) return ctx.skip(skipReason);
    const out = exportDoc([
      node("fx", {
        fills: [
          { id: "a", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: red } },
          { id: "b", visible: true, opacity: 0.5, blend: "normal", paint: { kind: "gradient", gradient: { kind: "radial", cx: 0.5, cy: 0.5, r: 0.5, stops: [{ id: "1", offset: 0, color: blue }, { id: "2", offset: 1, color: { ...blue, a: 255 } }] } } },
        ],
        shadows: [
          { id: "s1", visible: true, kind: "outer", blur: 8, spread: 2, offset_x: 3, offset_y: 4, color: { r: 0, g: 0, b: 0, a: 255 } },
          { id: "s2", visible: true, kind: "inner", blur: 4, spread: 0, offset_x: 0, offset_y: 1, color: { r: 255, g: 255, b: 255, a: 255 } },
        ],
        blur: { kind: "layer", radius: 6 },
        blend: { mode: "multiply", isolated: true },
        corners: { radii: [12, 12, 12, 12], smooth: 0, proportion_lock: true },
      }),
    ]);
    await page.setContent(out.files.find((f) => f.path.endsWith(".html"))!.content);
    const style = await page.locator(".lh-fx").evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundImage, shadow: s.boxShadow, filter: s.filter, blend: s.mixBlendMode, iso: s.isolation, radius: s.borderTopLeftRadius };
    });
    expect(style.bg).toMatch(/^radial-gradient\(.*\), linear-gradient\(/); // top layer first
    expect(style.shadow).toBe("rgb(255, 255, 255) 0px 1px 4px 0px inset, rgb(0, 0, 0) 3px 4px 8px 2px"); // top shadow first
    expect(style.filter).toBe("blur(3.7417px)");
    expect(style.blend).toBe("multiply");
    expect(style.iso).toBe("isolate");
    expect(style.radius).toBe("12px");
    expect(blockedRequests).toBe(0);
  }, 60_000);

  it("paints a diagonal gradient on a non-square box like sampleGradient", async (ctx) => {
    if (!page) return ctx.skip(skipReason);
    const gradient = { kind: "linear" as const, x0: 0.1, y0: 0, x1: 0.9, y1: 1, stops: [{ id: "1", offset: 0, color: red }, { id: "2", offset: 1, color: blue }] };
    const out = exportDoc([node("g", { fills: [{ id: "a", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient } }] })]);
    await page.setContent(`<style>body{margin:0}</style>${out.files.find((f) => f.path.endsWith(".html"))!.content}`);
    const png = await page.locator(".lh-g").screenshot();
    const samples = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx2 = canvas.getContext("2d")!;
      ctx2.drawImage(img, 0, 0);
      const at = (u: number, v: number) => Array.from(ctx2.getImageData(Math.floor(u * img.width), Math.floor(v * img.height), 1, 1).data);
      return [[0.25, 0.25], [0.5, 0.5], [0.75, 0.2], [0.3, 0.9], [0.9, 0.9]].map(([u, v]) => ({ u: u!, v: v!, px: at(u!, v!) }));
    }, png.toString("base64"));
    for (const { u, v, px } of samples) {
      const want = sampleGradient(gradient, u, v);
      expect(Math.abs(px[0]! - want.r), `r at ${u},${v}`).toBeLessThanOrEqual(6);
      expect(Math.abs(px[2]! - want.b), `b at ${u},${v}`).toBeLessThanOrEqual(6);
    }
    expect(blockedRequests).toBe(0);
  }, 60_000);

  it("strokes: inner, outer and centre rings land on the right pixels and the box does not move", async (ctx) => {
    if (!page) return ctx.skip(skipReason);
    const stroke = (align: "inner" | "center" | "outer", extra: object = {}) => ({ id: "s", visible: true, thickness: 6, align, cap: "butt" as const, join: "miter" as const, dash: [], color: { r: 255, g: 0, b: 0, a: 255 }, ...extra });
    const g = (x: number) => ({ x, y: 40, width: 100, height: 60, rotation: 0 });
    const out = exportDoc([
      node("si", { strokes: [stroke("inner")] }, { geometry: g(20) }),
      node("so", { strokes: [stroke("outer")] }, { geometry: g(160) }),
      node("sc", { strokes: [stroke("center")] }, { geometry: g(300) }),
      node("sd", { strokes: [stroke("inner", { dash: [12, 6] })] }, { geometry: g(440) }),
    ]);
    await page.setContent(`<style>body{margin:0;background:#fff}</style>${out.files.find((f) => f.path.endsWith(".html"))!.content}`);
    const rects = await page.evaluate(() => ["si", "so", "sc", "sd"].map((id) => {
      const r = document.querySelector(`.lh-${id}`)!.getBoundingClientRect();
      const s = getComputedStyle(document.querySelector(`.lh-${id}`)!);
      return { id, width: r.width, height: r.height, outline: s.outlineStyle };
    }));
    for (const r of rects) expect([r.width, r.height], `${r.id} keeps its 100x60 box`).toEqual([100, 60]);
    expect(rects[3]!.outline).toBe("dashed");
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: 600, height: 400 } });
    const sample = async (points: Array<[number, number]>) =>
      page!.evaluate(async ([b64, pts]) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const c = canvas.getContext("2d")!;
        c.drawImage(img, 0, 0);
        return (pts as Array<[number, number]>).map(([x, y]) => Array.from(c.getImageData(x, y, 1, 1).data).slice(0, 3).join(","));
      }, [png.toString("base64"), points] as const);
    const RED = "255,0,0";
    const WHITE = "255,255,255";
    // inner: band is x 20..26 inside the box
    expect(await sample([[23, 70], [30, 70], [17, 70]])).toEqual([RED, WHITE, WHITE]);
    // outer: band is x 154..160 outside the box
    expect(await sample([[157, 70], [163, 70], [150, 70]])).toEqual([RED, WHITE, WHITE]);
    // centre: 3px each side of the edge at x=300
    expect(await sample([[298, 70], [302, 70], [306, 70], [294, 70]])).toEqual([RED, RED, WHITE, WHITE]);
  }, 60_000);
});
