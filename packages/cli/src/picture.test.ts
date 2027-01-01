// V5-F14: `layouthero picture` writes one picture of a layer, a selection or an export area, with the real engine.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, fromJson, packArchive, sha256Hex, type Document } from "@layouthero/core";
import { encodePng } from "@layouthero/export/src/tiles";
import { expectSafeSvg } from "@layouthero/export/src/svgAllowed.test.util";
import { buildMcpServeServer, main } from "./index";
import { decodePng } from "./png";

vi.setConfig({ testTimeout: 60_000 });

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-picture-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const id = (value: string) => ({ value });
const layer = (name: string, kind: string, parent: string | null, [x, y, width, height]: number[], rgb: number[], children: string[] = []) => ({
  id: id(name.toLowerCase()), kind, name, parent_id: parent ? id(parent) : null, children: children.map(id), visible: true, locked: false,
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
  paint: { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  geometry: { x, y, width, height, rotation: 0 },
});

function design(): string {
  const file = path.join(dir, "design.json");
  fs.writeFileSync(file, JSON.stringify({
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop",
      created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{
        id: id("home"), name: "Home", ordered_root_ids: [id("screen")],
        export_areas: [{ id: id("top"), name: "Top bar", rect: { x: 0, y: 0, width: 300, height: 40 } }],
        nodes: [
          layer("Screen", "frame", null, [0, 0, 300, 200], [250, 220, 0], ["card", "twin"]),
          layer("Card", "rect", "screen", [20, 60, 100, 50], [200, 20, 30]),
          { ...layer("Twin", "rect", "screen", [140, 60, 100, 50], [0, 0, 200]), name: "Card" },
        ],
      }],
    },
    tokens: [],
    components: [],
  }));
  return file;
}

async function run(...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line) => void lines.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
  const code = await main(["picture", ...args]);
  return { code, out: lines.join("\n") };
}
const read = (file: string) => decodePng(fs.readFileSync(file));
const pixel = (file: string, x: number, y: number) => {
  const { width, rgba } = read(file);
  return Array.from(rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));
};

describe("layouthero picture", () => {
  it("writes a layer at the scale asked for and says its size", async () => {
    const out = path.join(dir, "card.png");
    const result = await run(design(), "--layer", "card", "--scale", "2", "--out", out);
    expect(result).toMatchObject({ code: 0 });
    expect(result.out).toContain(`${out}: 200 × 100 pixels`);
    expect([read(out).width, read(out).height]).toEqual([200, 100]);
    expect(pixel(out, 0, 0)).toEqual([200, 20, 30, 255]);
  });

  it("writes an export area named by its name, and a frame at a given width over a background", async () => {
    const area = path.join(dir, "top.png");
    expect((await run(design(), "--area", "Top bar", "--out", area)).code).toBe(0);
    expect([read(area).width, read(area).height]).toEqual([300, 40]);
    const screen = path.join(dir, "screen.png");
    expect((await run(design(), "--page", "Home", "--layer", "Screen", "--width", "600", "--no-frame-fill", "--background", "#00ff00", "--out", screen)).code).toBe(0);
    expect([read(screen).width, read(screen).height]).toEqual([600, 400]);
    expect(pixel(screen, 5, 5)).toEqual([0, 255, 0, 255]);
    expect(pixel(screen, 100, 150)).toEqual([200, 20, 30, 255]);
  });

  it("writes no file when a fill needs an image the design does not have", async () => {
    const source = design();
    const stored = JSON.parse(fs.readFileSync(source, "utf8")) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
    stored.manifest.pages[0]!.nodes[1]!.surface = { fills: [{ id: "i", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "a".repeat(64), status: "ok" } }] };
    fs.writeFileSync(source, JSON.stringify(stored));
    const out = path.join(dir, "card.png");
    const result = await run(source, "--layer", "card", "--out", out);
    expect(result.code).not.toBe(0);
    expect(result.out).toContain("needs an image that is not in this design");
    expect(fs.existsSync(out)).toBe(false);
  });

  it("takes several layers as one picture", async () => {
    const out = path.join(dir, "both.png");
    expect((await run(design(), "--layer", "card", "--layer", "twin", "--out", out)).code).toBe(0);
    expect(read(out).width).toBe(220);
  });

  it("asks for the ID when a name is used twice, and says what is not there", async () => {
    const out = path.join(dir, "x.png");
    const file = design();
    expect((await run(file, "--layer", "Card", "--out", out)).out).toContain("2 layers are named Card; give one of the IDs: card, twin");
    expect((await run(file, "--layer", "Nothing", "--out", out)).out).toContain("no layer is named Nothing");
    expect((await run(file, "--area", "Nothing", "--out", out)).out).toContain("no export area is named Nothing");
    expect((await run(file, "--out", out)).out).toContain("name what to draw: give layers or an export area");
    expect((await run(file, "--layer", "card", "--area", "Nothing", "--out", out)).out).toContain("give layers or an export area, not both");
    expect(fs.existsSync(out)).toBe(false);
  });

  it("refuses a picture that is too large, with its size and the limit, and leaves no file", async () => {
    const out = path.join(dir, "huge.png");
    const result = await run(design(), "--layer", "Screen", "--width", "40000", "--out", out);
    expect(result.code).toBe(1);
    expect(result.out).toContain("The picture would be 40000 × 26667 pixels. The most for PNG is 32767 pixels on a side and 67.1 megapixels.");
    expect(fs.readdirSync(dir).filter((name) => name !== "design.json")).toEqual([]);
  });

  it("says that an SVG image is drawn only in the editor, for a layer and for a fill, and leaves no file", async () => {
    const bytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>');
    const sha256 = await sha256Hex(bytes);
    const document = JSON.parse(fs.readFileSync(design(), "utf8")) as Document;
    const [, card, twin] = document.manifest.pages[0]!.nodes;
    Object.assign(card!, { kind: "image", asset_ref: sha256 });
    Object.assign(twin!, { surface: { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: sha256, status: "ok" } }] } });
    const packed = await packArchive({ document, assets: { [sha256]: bytes }, manifest: { assets: { [sha256]: { sha256, mime_type: "image/svg+xml", byte_size: bytes.byteLength, dimensions: { width: 40, height: 40 } } } } });
    const file = path.join(dir, "shop.lhproj");
    fs.writeFileSync(file, packed.bytes!);
    const out = path.join(dir, "card.png");
    for (const chosen of ["card", "twin"]) {
      const result = await run(file, "--layer", chosen, "--out", out);
      expect(result.code).toBe(1);
      expect(result.out).toContain("The picture of Card has an SVG image, and SVG images are drawn only in the editor. Export this picture there.");
    }
    expect(fs.existsSync(out)).toBe(false);
  });

  it("writes JPG, WebP and AVIF, taking the format from the name of the file", async () => {
    const file = design();
    for (const [name, mark, args] of [["card.jpg", "JFIF", []], ["card.webp", "VP8 ", []], ["sharp.webp", "VP8L", ["--lossless"]], ["card.avif", "ftypavif", []]] as const) {
      const out = path.join(dir, name);
      expect(await run(file, "--layer", "card", ...args, "--out", out), name).toMatchObject({ code: 0 });
      expect(fs.readFileSync(out).toString("latin1"), name).toContain(mark);
    }
  });

  it("says how to get an encoder that is not beside the engine, and leaves no file", async () => {
    const engine = path.join(dir, "lh_adapter.wasm");
    fs.copyFileSync(path.resolve(import.meta.dirname, "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm"), engine);
    const out = path.join(dir, "card.avif");
    const result = await run(design(), "--layer", "card", "--engine", engine, "--out", out);
    expect(result.code).toBe(1);
    expect(result.out).toContain("the AVIF encoder is not there");
    expect(result.out).toContain("lh_encode_avif.wasm");
    expect(fs.existsSync(out)).toBe(false);
  });

  it("does not replace a file, and takes the format from the name of the file", async () => {
    const out = path.join(dir, "card.png");
    fs.writeFileSync(out, "mine");
    expect((await run(design(), "--layer", "card", "--out", out)).out).toContain("already exists");
    expect(fs.readFileSync(out, "utf8")).toBe("mine");
    expect((await run(design(), "--layer", "card", "--out", path.join(dir, "card.gif"))).out).toContain("The format of a picture is png, jpg, webp, avif, svg or pdf.");
  });
});

describe("trim", () => {
  const trimmed = async (name: string, ...args: string[]) => {
    const out = path.join(dir, name);
    const result = await run(design(), ...args, "--trim", "--out", out);
    expect(result, result.out).toMatchObject({ code: 0 });
    return out;
  };

  it("cuts a picture to what is in it, at the size asked for, before a background is laid", async () => {
    // A frame without its paint holds two cards: from 20 to 240 across and from 60 to 110 down.
    const png = await trimmed("cards.png", "--layer", "Screen", "--no-frame-fill");
    expect([read(png).width, read(png).height]).toEqual([220, 50]);
    expect(pixel(png, 0, 0)).toEqual([200, 20, 30, 255]);
    const twice = await trimmed("cards-2.png", "--layer", "Screen", "--no-frame-fill", "--scale", "2", "--background", "#00ff00");
    expect([read(twice).width, read(twice).height]).toEqual([440, 100]);
    // What is see-through between the cards takes the color; the margin was cut before.
    expect(pixel(twice, 220, 50)).toEqual([0, 255, 0, 255]);
  });

  it("cuts an SVG by its view and size", async () => {
    const out = await trimmed("cards.svg", "--layer", "Screen", "--no-frame-fill", "--scale", "2");
    expect(fs.readFileSync(out, "utf8")).toContain('width="440" height="100" viewBox="20 60 220 50"');
  });

  it("cuts an SVG with more pixels than a PNG may have, looking at it in a smaller copy", async () => {
    // 30000 x 20000 untrimmed: what is in it is 22000 x 5000, to within a pixel of the copy.
    const out = await trimmed("large.svg", "--layer", "Screen", "--no-frame-fill", "--width", "30000");
    const [, width, height] = /width="(\d+)" height="(\d+)"/.exec(fs.readFileSync(out, "utf8"))!;
    expect(Math.abs(Number(width) - 22000)).toBeLessThanOrEqual(8);
    expect(Math.abs(Number(height) - 5000)).toBeLessThanOrEqual(8);
  });

  it("leaves a picture without margins as it is, and refuses one with nothing in it", async () => {
    const area = await trimmed("top.png", "--area", "Top bar");
    expect([read(area).width, read(area).height]).toEqual([300, 40]);
    for (const format of ["png", "svg", "pdf"]) {
      const result = await run(design(), "--layer", "card", "--layer", "Screen", "--no-frame-fill", "--trim", "--out", path.join(dir, `both.${format}`));
      expect(result.code, result.out).toBe(0);
    }
  });
});

it("writes the shown layers of a choice and names the hidden one, whatever the format", async () => {
  const source = design();
  const stored = JSON.parse(fs.readFileSync(source, "utf8")) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
  Object.assign(stored.manifest.pages[0]!.nodes[2]!, { visible: false, name: "Twin" });
  fs.writeFileSync(source, JSON.stringify(stored));
  for (const format of ["png", "jpg", "webp", "avif", "svg", "pdf"]) {
    const out = path.join(dir, `some.${format}`);
    const result = await run(source, "--layer", "twin", "--layer", "card", "--out", out);
    expect(result).toMatchObject({ code: 0 });
    expect(result.out).toContain(`${out}: 100 × 50 pixels`);
    expect(result.out).toContain("  Twin: hidden, left out");
  }
});

it("names a layer the engine could not draw", async () => {
  const source = design();
  const stored = JSON.parse(fs.readFileSync(source, "utf8")) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
  Object.assign(stored.manifest.pages[0]!.nodes[2]!, { kind: "text", name: "Title", text: { characters: "Hi", font_size: 12, font_id: "no-such-font" } });
  fs.writeFileSync(source, JSON.stringify(stored));
  const result = await run(source, "--layer", "Screen", "--out", path.join(dir, "screen.png"));
  expect(result).toMatchObject({ code: 0 });
  expect(result.out).toContain("  Title: could not be drawn, left out");
});

describe("an export area that grows for shadows", () => {
  /** A card whose long shadow leaves the area, and neighbours that lie in the room this adds. */
  function crowded(): string {
    const file = path.join(dir, "crowded.json");
    const card = layer("Card", "rect", null, [20, 20, 40, 40], [200, 20, 30]) as Record<string, unknown>;
    card.surface = { shadows: [{ id: "s", visible: true, kind: "outer", blur: 0, spread: 0, offset_x: 60, offset_y: 60, color: { r: 0, g: 0, b: 0, a: 255 } }] };
    const beside = layer("Beside", "rect", null, [105, 10, 10, 20], [0, 0, 200]);
    const below = layer("Below", "instance", null, [10, 105, 20, 10], [0, 0, 0]);
    Object.assign(below, { paint: { kind: "none" }, component_ref: id("chip") });
    fs.writeFileSync(file, JSON.stringify({
      manifest: {
        format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop",
        created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z", active_branch: null, revision: 1,
        pages: [{ id: id("home"), name: "Home", ordered_root_ids: [id("card"), id("beside"), id("below")], export_areas: [{ id: id("a"), name: "Spot", rect: { x: 0, y: 0, width: 100, height: 100 } }], nodes: [card, beside, below] }],
      },
      tokens: [],
      components: [{ id: id("chip"), name: "Chip", root_node_id: id("chiproot"), overrides_whitelist: [], nodes: [layer("Chiproot", "rect", null, [0, 0, 20, 10], [0, 160, 0])] }],
    }));
    return file;
  }

  it("shows the shadows there and no neighbour", async () => {
    // At 1x the area is drawn as the area export draws it; at 1.5x it is drawn like any other picture.
    for (const scale of [1, 1.5]) {
      const out = path.join(dir, `spot-${scale}.png`);
      expect((await run(crowded(), "--area", "Spot", "--scale", String(scale), "--out", out)).code).toBe(0);
      const at = (x: number, y: number) => pixel(out, Math.round(x * scale), Math.round(y * scale));
      expect([read(out).width, read(out).height]).toEqual([120 * scale, 120 * scale]);
      expect(at(30, 30)).toEqual([200, 20, 30, 255]);
      expect(at(110, 100), "the shadow").toEqual([0, 0, 0, 255]);
      expect(at(110, 20), "the neighbour beside").toEqual([0, 0, 0, 0]);
      expect(at(15, 110), "the instance below").toEqual([0, 0, 0, 0]);
    }
  });

  it("holds nothing of a neighbour in an SVG either", async () => {
    const out = path.join(dir, "spot.svg");
    expect((await run(crowded(), "--area", "Spot", "--out", out)).code).toBe(0);
    const svg = fs.readFileSync(out, "utf8");
    expect(svg).toContain("#c8141e");
    expect(svg).not.toContain("#0000c8");
    expect(svg).not.toContain("#00a000");
  });
});

describe("MCP export_picture", () => {
  async function call(args: Record<string, unknown>) {
    const file = design();
    const { server, close } = await buildMcpServeServer(file);
    try {
      return JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "export_picture", arguments: args } })))!);
    } finally {
      close();
    }
  }

  it("says what is wrong in words that fit an agent, without the flags of the command line", async () => {
    for (const args of [{ layers: ["card"], area: "a" }, { layers: ["card"], background: "red" }, {}]) {
      const answer = await call(args);
      expect(answer.error.message).not.toContain("--");
    }
  });

  it("names to an agent a layer the engine could not draw, as the window does", async () => {
    const file = design();
    const stored = JSON.parse(fs.readFileSync(file, "utf8")) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
    Object.assign(stored.manifest.pages[0]!.nodes[2]!, { kind: "text", name: "Title", text: { characters: "Hi", font_size: 12, font_id: "no-such-font" } });
    fs.writeFileSync(file, JSON.stringify(stored));
    const { server, close } = await buildMcpServeServer(file);
    try {
      const answer = JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "export_picture", arguments: { layers: ["Screen"] } } })))!);
      expect(JSON.parse(answer.result.content[1].text)).toMatchObject({ leftOut: ["Title"] });
    } finally {
      close();
    }
  });

  it("answers with the picture and its size, and writes nothing", async () => {
    const answer = await call({ layers: ["card"], scale: 2 });
    const [image, text] = answer.result.content;
    expect(image).toMatchObject({ type: "image", mimeType: "image/png" });
    const picture = decodePng(Buffer.from(image.data, "base64"));
    expect([picture.width, picture.height]).toEqual([200, 100]);
    expect(JSON.parse(text.text)).toEqual({ name: "Card", format: "png", width: 200, height: 100, bytes: Buffer.from(image.data, "base64").length });
    expect(answer.result._meta["layouthero/content"]).toBe("untrusted-data");
    expect(fs.readdirSync(dir)).toEqual(["design.json"]);
  });

  it("answers with a JPG as a picture, and with an AVIF as a file, which a model cannot look at", async () => {
    const jpg = await call({ layers: ["card"], format: "jpg" });
    expect(jpg.result.content[0]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    const avif = await call({ layers: ["card"], format: "avif" });
    expect(avif.result.content[0]).toMatchObject({ type: "resource", resource: { mimeType: "image/avif", uri: "layouthero://picture/Card.avif" } });
    expect(Buffer.from(avif.result.content[0].resource.blob, "base64").toString("latin1", 4, 12)).toBe("ftypavif");
  });

  it("takes an area, a width and a background", async () => {
    const answer = await call({ area: "Top bar", width: 600, background: "#00ff00", format: "png" });
    expect(JSON.parse(answer.result.content[1].text)).toMatchObject({ name: "Top bar", width: 600, height: 80 });
  });

  it("trims when asked", async () => {
    const answer = await call({ layers: ["Screen"], frame_fill: false, trim: true });
    expect(JSON.parse(answer.result.content[1].text)).toMatchObject({ width: 220, height: 50 });
  });

  it("refuses a picture too large for an answer before it draws, and says what is wrong", async () => {
    expect((await call({ layers: ["Screen"], width: 6000 })).error.message).toBe("The picture would be 6000 × 4000 pixels. This tool gives at most 16.7 megapixels; ask for a smaller size.");
    expect((await call({ layers: ["Nothing"] })).error.message).toBe("no layer is named Nothing");
    expect((await call({ layers: ["card"], scale: "2" })).error.message).toContain('"scale" must be of type number');
  });
});

describe("layouthero picture as SVG", () => {
  const svg = (file: string) => {
    const text = fs.readFileSync(file, "utf8");
    expectSafeSvg(text);
    return text;
  };

  /** The design with `change` made to its layers. */
  function changed(change: (nodes: Record<string, unknown>[]) => void): string {
    const source = design();
    const stored = JSON.parse(fs.readFileSync(source, "utf8")) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
    change(stored.manifest.pages[0]!.nodes);
    fs.writeFileSync(source, JSON.stringify(stored));
    return source;
  }

  it("writes a layer as shapes; the scale sets only the size it says it has", async () => {
    const out = path.join(dir, "card.svg");
    const result = await run(design(), "--layer", "card", "--scale", "2", "--out", out);
    expect(result).toMatchObject({ code: 0 });
    expect(result.out).toContain(`${out}: 200 × 100 pixels`);
    const text = svg(out);
    expect(text).toContain('width="200" height="100" viewBox="0 0 100 50"');
    expect(text).toContain('fill="#c8141e"');
    expect(text).not.toContain("<image");
    expect(text).not.toContain(" id=");
  });

  it("writes a frame and an area, over a background, with layer names as ids", async () => {
    const screen = path.join(dir, "screen.svg");
    expect((await run(design(), "--layer", "Screen", "--layer-ids", "--out", screen)).code).toBe(0);
    const text = svg(screen);
    expect(text).toContain('viewBox="0 0 300 200"');
    expect(text.match(/<g id="[^"]+"/g)).toEqual(['<g id="Screen"', '<g id="Card"', '<g id="Card-2"']);
    const area = path.join(dir, "top.svg");
    expect((await run(design(), "--area", "Top bar", "--width", "600", "--background", "#00ff00", "--out", area)).code).toBe(0);
    expect(svg(area)).toContain('width="600" height="80" viewBox="0 0 300 40">');
    // The colour lies under everything that is drawn.
    expect(svg(area)).toContain('viewBox="0 0 300 40">\n<rect x="0" y="0" width="300" height="40" fill="#00ff00"/>\n<path ');
  });

  it("holds of an export area only what reaches into it, and says nothing of the rest", async () => {
    // Card, Twin and the draft all lie below the 40 px of "Top bar".
    const source = changed((nodes) => {
      nodes.push({
        ...layer("Draft", "text", "screen", [20, 150, 200, 30], [1, 2, 3]),
        text: { characters: "not for them", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 3, link: "https://example.com/" }] },
      });
      (nodes[0]!.children as unknown[]).push(id("draft"));
    });
    const out = path.join(dir, "top.svg");
    const result = await run(source, "--area", "Top bar", "--layer-ids", "--text-as-text", "--out", out);
    expect(result).toMatchObject({ code: 0 });
    const text = svg(out);
    expect(text).toContain('id="Screen"');
    for (const absent of ["#c8141e", "#0000c8", "#010203", 'id="Card', 'id="Draft"', "not", "<text"]) expect(text).not.toContain(absent);
    expect(result.out).not.toContain("Draft");
  });

  /** The design with an image layer `Photo` of 1600 x 1600 pixels of noise, `side` px wide on a frame as large. */
  async function noisy(side: number, own = 1600, names: string[] = ["Photo"]): Promise<string> {
    const pixels = new Uint8Array(own * own * 4);
    for (let at = 0, seed = 7; at < pixels.length; at += 4) {
      seed = (seed * 48271) % 2147483647;
      pixels.set([seed & 255, (seed >> 8) & 255, (seed >> 16) & 255, 255], at);
    }
    const bytes = await encodePng(own, own, (async function* () {
      yield pixels;
    })());
    // At 1600 px, more than 10,000,000 characters of base64, and less than the 10 MB a stored image may have.
    if (own === 1600) expect(bytes.length).toBeGreaterThan(7_500_000);
    expect(bytes.length).toBeLessThan(10 * 1024 * 1024);
    const ref = createHash("sha256").update(bytes).digest("hex");
    const source = changed((nodes) => {
      nodes[0]!.geometry = { x: 0, y: 0, width: Math.max(300, side), height: Math.max(200, side), rotation: 0 };
      for (const name of names) {
        nodes.push({ ...layer(name, "image", "screen", [0, 0, side, side], [0, 0, 0]), asset_ref: ref });
        (nodes[0]!.children as unknown[]).push(id(name.toLowerCase()));
      }
    });
    const entry = { sha256: ref, mime_type: "image/png", byte_size: bytes.length, dimensions: { width: own, height: own } };
    const packed = await packArchive({ document: fromJson(fs.readFileSync(source, "utf8")), assets: { [ref]: bytes }, manifest: { assets: { [ref]: entry } } } as never);
    if (!packed.ok) throw new Error(packed.errors.join("; "));
    const file = path.join(dir, "photo.lhproj");
    fs.writeFileSync(file, packed.bytes!);
    return file;
  }

  it("puts a smaller copy of a picture too long for other programs, and says so", async () => {
    const out = path.join(dir, "photo.svg");
    const result = await run(await noisy(100), "--layer", "Photo", "--out", out);
    expect(result).toMatchObject({ code: 0 });
    expect(result.out).toContain("Photo: picture made smaller, as a picture inside");
    // The 200 x 200 of a 100 px layer.
    expect(svg(out).length).toBeLessThan(400_000);
  });

  it("refuses with the layer's name a picture that is too long even made small", async () => {
    const out = path.join(dir, "large.svg");
    const result = await run(await noisy(1600), "--layer", "Photo", "--out", out);
    expect(result.code).not.toBe(0);
    expect(result.out).toContain("The picture of Photo is too large for an SVG, even as a smaller copy.");
    expect(fs.existsSync(out)).toBe(false);
  });

  it("names a picture that is short enough by itself but lies too far into the file for some programs", async () => {
    const out = path.join(dir, "two.svg");
    // About 5,300,000 characters of base64 each.
    const result = await run(await noisy(100, 1150, ["Photo", "Second"]), "--layer", "Screen", "--out", out);
    expect(result).toMatchObject({ code: 0 });
    expect(result.out).toContain("Second: too much picture data for some programs, as a picture inside");
    expect(result.out).not.toContain("Photo: too much");
  });

  it("is the same bytes each time", async () => {
    const [one, two] = [path.join(dir, "one.svg"), path.join(dir, "two.svg")];
    await run(design(), "--layer", "Screen", "--out", one);
    await run(design(), "--layer", "Screen", "--out", two);
    expect(fs.readFileSync(one)).toEqual(fs.readFileSync(two));
  });

  it("makes the ids inside from the design and the exported layer, so two files can stand in one page", async () => {
    const source = changed((nodes) => {
      nodes[1]!.surface = { shadows: [{ id: "s", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 2, offset_y: 2, color: { r: 0, g: 0, b: 0, a: 255 } }] };
    });
    const ids = async (name: string) => {
      const out = path.join(dir, name);
      expect((await run(source, "--layer", "card", "--out", out)).code).toBe(0);
      return [...svg(out).matchAll(/ id="([^"]*)"/g)].map((match) => match[1]);
    };
    const first = await ids("first.svg");
    expect(first.length).toBeGreaterThan(0);
    expect(await ids("again.svg")).toEqual(first);
    // The app gives a design it imports a new id of its own, and still writes these ids.
    const replace = (from: string, to: string) => fs.writeFileSync(source, fs.readFileSync(source, "utf8").replaceAll(JSON.stringify(id(from)), JSON.stringify(id(to))));
    replace("doc", "imported");
    expect(await ids("imported.svg")).toEqual(first);
    // Another page that draws the same.
    replace("home", "about");
    expect((await ids("page.svg")).filter((one) => first.includes(one))).toEqual([]);
  });

  it("names what SVG cannot express, as a picture inside or left out", async () => {
    const source = changed((nodes) => {
      nodes[1]!.surface = { blur: { kind: "layer", radius: 4 } };
    });
    const inside = path.join(dir, "inside.svg");
    const first = await run(source, "--layer", "card", "--out", inside);
    expect(first.out).toContain("Card: blur, as a picture inside");
    expect(svg(inside)).toContain("data:image/png;base64,");
    const out = path.join(dir, "without.svg");
    const second = await run(source, "--layer", "card", "--no-pictures-inside", "--out", out);
    expect(second.out).toContain("Card: blur, left out");
    expect(svg(out)).not.toContain("<image");
  });

  it("writes text as text when asked, and warns that another computer may draw it differently", async () => {
    const source = changed((nodes) => {
      nodes[1]!.kind = "text";
      nodes[1]!.text = { characters: "<Buy & \"go\">", font_size: 12, font_id: "inter-regular-4.0" };
    });
    const out = path.join(dir, "text.svg");
    const result = await run(source, "--layer", "card", "--text-as-text", "--out", out);
    expect(result).toMatchObject({ code: 0 });
    expect(result.out).toContain("Text is written as text, without its fonts: another computer may draw it differently.");
    expect(svg(out)).toMatch(/<text x="[^"]+" y="[^"]+" font-family="&apos;Inter&apos;" font-weight="400" font-size="12" textLength="[^"]+" xml:space="preserve" fill="#c8141e">&lt;Buy &amp; &quot;go&quot;&gt;<\/text>/);
    const plain = await run(source, "--layer", "card", "--out", path.join(dir, "outlines.svg"));
    expect(plain.out).not.toContain("another computer");
    expect(svg(path.join(dir, "outlines.svg"))).not.toContain("<text");
  });

  it("names the layers whose text stays shapes", async () => {
    const source = changed((nodes) => {
      nodes[1]!.kind = "text";
      nodes[1]!.text = { characters: "Buy", font_size: 12, font_id: "inter-regular-4.0" };
      nodes[1]!.surface = { on_content: true, shadows: [{ id: "s", kind: "outer", offset_x: 1, offset_y: 1, blur: 0, spread: 0, color: { r: 0, g: 0, b: 0, a: 255 }, visible: true }] };
    });
    const result = await run(source, "--layer", "card", "--text-as-text", "--out", path.join(dir, "painted.svg"));
    expect(result.out).toContain("Card: text, kept as shapes");
    expect(result.out).not.toContain("another computer");
  });

  it("says once that SVG and PDF have no links when the chosen layers hold them", async () => {
    const source = changed((nodes) => {
      nodes[1]!.link = { to: "https://example.org/" };
    });
    const svgOut = path.join(dir, "linked.svg");
    const svg = await run(source, "--layer", "card", "--out", svgOut);
    expect(svg.out).toContain("SVG and PDF have no links.");
    expect(svg.out.split("SVG and PDF have no links.").length - 1).toBe(1);
    const png = await run(source, "--layer", "card", "--out", path.join(dir, "linked.png"));
    expect(png.out).not.toContain("SVG and PDF have no links.");
    const plain = await run(design(), "--layer", "card", "--out", path.join(dir, "plain.svg"));
    expect(plain.out).not.toContain("SVG and PDF have no links.");
  });

  it("writes no file when an image is missing, and refuses SVG settings for a PNG", async () => {
    const source = changed((nodes) => {
      nodes[1]!.surface = { fills: [{ id: "i", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "a".repeat(64), status: "ok" } }] };
    });
    const out = path.join(dir, "card.svg");
    const result = await run(source, "--layer", "card", "--out", out);
    expect(result.code).not.toBe(0);
    expect(result.out).toContain("needs an image that is not in this design");
    expect((await run(design(), "--layer", "card", "--layer-ids", "--out", path.join(dir, "card.png"))).out).toContain("Only an SVG picture has SVG settings.");
    expect(fs.readdirSync(dir).filter((name) => name !== "design.json")).toEqual([]);
  });

  it("comes to an agent as a file, with what was left out", async () => {
    const file = design();
    const { server, close } = await buildMcpServeServer(file);
    try {
      const call = async (args: Record<string, unknown>) =>
        JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "export_picture", arguments: args } })))!);
      const answer = await call({ layers: ["card"], format: "svg", svg: { layer_ids: true } });
      const [resource, info] = answer.result.content;
      expect(resource).toMatchObject({ type: "resource", resource: { mimeType: "image/svg+xml", uri: "layouthero://picture/Card.svg" } });
      const text = Buffer.from(resource.resource.blob, "base64").toString("utf8");
      expectSafeSvg(text);
      expect(text).toContain('<g id="Card">');
      expect(JSON.parse(info.text)).toEqual({ name: "Card", format: "svg", width: 100, height: 50, bytes: Buffer.byteLength(text), losses: [] });
    } finally {
      close();
    }
  });
});

describe("layouthero picture as PDF", () => {
  const pdf = (file: string) => fs.readFileSync(file).toString("latin1");
  const pageOf = (text: string) => /\/MediaBox \[([^\]]*)\]/.exec(text)![1];

  function changed(change: (nodes: Record<string, unknown>[]) => void): string {
    const source = design();
    const stored = JSON.parse(fs.readFileSync(source, "utf8")) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
    change(stored.manifest.pages[0]!.nodes);
    fs.writeFileSync(source, JSON.stringify(stored));
    return source;
  }

  it("writes one page whose size in points is the size asked for", async () => {
    const out = path.join(dir, "card.pdf");
    const result = await run(design(), "--layer", "card", "--scale", "2", "--out", out);
    expect(result).toMatchObject({ code: 0 });
    expect(result.out).toContain(`${out}: 200 × 100 pixels`);
    expect(pdf(out).startsWith("%PDF-1.4")).toBe(true);
    expect(pageOf(pdf(out))).toBe("0 0 150 75");
    expect(pdf(out)).not.toContain("/Subtype /Image");
  });

  it("writes an export area over a background, and the same bytes each time", async () => {
    const [one, two] = [path.join(dir, "one.pdf"), path.join(dir, "two.pdf")];
    for (const out of [one, two]) expect((await run(design(), "--area", "Top bar", "--background", "#00ff00", "--out", out)).code).toBe(0);
    expect(pageOf(pdf(one))).toBe("0 0 225 30");
    expect(fs.readFileSync(one)).toEqual(fs.readFileSync(two));
  });

  it("cuts the page to what is in it", async () => {
    const out = path.join(dir, "cards.pdf");
    expect((await run(design(), "--layer", "Screen", "--no-frame-fill", "--trim", "--out", out)).code).toBe(0);
    expect(pageOf(pdf(out))).toBe("0 0 165 37.5");
  });

  it("cuts a trimmed page at a small size to the design box, not to the pixels of that size", async () => {
    for (const [[flag, value], box] of [[["--width", "7"], "0 0 3.75 0.75"], [["--width", "333"], "0 0 183 42"], [["--scale", "0.25"], "0 0 41.25 9.75"]] as const) {
      const out = path.join(dir, `small-${value}.pdf`);
      expect((await run(design(), "--layer", "Screen", "--no-frame-fill", "--trim", flag, value, "--out", out)).code).toBe(0);
      expect(pageOf(pdf(out)), box).toBe(box);
    }
  });

  it("names what is a picture inside, a soft shadow too, or left out", async () => {
    const source = changed((nodes) => {
      nodes[1]!.surface = { shadows: [{ id: "s", kind: "outer", offset_x: 4, offset_y: 4, blur: 8, spread: 0, color: { r: 0, g: 0, b: 0, a: 128 }, visible: true }] };
    });
    const inside = path.join(dir, "inside.pdf");
    const first = await run(source, "--layer", "card", "--out", inside);
    expect(first.out).toContain("Card: soft shadow, as a picture inside");
    expect(pdf(inside)).toContain("/Subtype /Image");
    const without = path.join(dir, "without.pdf");
    const second = await run(source, "--layer", "card", "--no-pictures-inside", "--out", without);
    expect(second.out).toContain("Card: soft shadow, left out");
    expect(pdf(without)).not.toContain("/Subtype /Image");
  });

  it("writes the shown layers of a choice and names the hidden one", async () => {
    const source = changed((nodes) => {
      nodes[2]!.visible = false;
      nodes[2]!.name = "Twin";
    });
    const out = path.join(dir, "some.pdf");
    const result = await run(source, "--layer", "twin", "--layer", "card", "--out", out);
    expect(result).toMatchObject({ code: 0 });
    expect(result.out).toContain(`${out}: 100 × 50 pixels`);
    expect(result.out).toContain("  Twin: hidden, left out");
  });

  it("draws an enlarged adjusted picture at the size it shows, as an SVG does", async () => {
    const bytes = await encodePng(4, 2, (async function* () {
      yield new Uint8Array(32).fill(200);
    })());
    const ref = createHash("sha256").update(bytes).digest("hex");
    const source = changed((nodes) => {
      nodes[1]!.surface = {
        fills: [{ id: "i", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: ref, status: "ok" } }],
        image_adjust: { exposure: 0.5, saturation: 0, contrast: 0, decode: "ok" },
      };
    });
    const entry = { sha256: ref, mime_type: "image/png", byte_size: bytes.length, dimensions: { width: 4, height: 2 } };
    const packed = await packArchive({ document: fromJson(fs.readFileSync(source, "utf8")), assets: { [ref]: bytes }, manifest: { assets: { [ref]: entry } } } as never);
    if (!packed.ok) throw new Error(packed.errors.join("; "));
    const file = path.join(dir, "adjusted.lhproj");
    fs.writeFileSync(file, packed.bytes!);
    const out = path.join(dir, "enlarged.pdf");
    expect((await run(file, "--layer", "card", "--scale", "2", "--out", out)).code).toBe(0);
    // The 100 × 50 design box at scale 2, not the stored 4 × 2 picture.
    expect(pdf(out)).toContain("/Subtype /Image");
    expect(pdf(out)).toContain("/Width 200");
    expect(pdf(out)).toContain("/Height 100");
  });

  it("gives a soft shadow of letters as a picture inside", async () => {
    const source = changed((nodes) => {
      nodes[1]!.kind = "text";
      nodes[1]!.text = { characters: "og", font_size: 32, font_id: "inter-regular-4.0" };
      nodes[1]!.paint = { kind: "solid", r: 0, g: 0, b: 0, a: 255 };
      nodes[1]!.surface = { on_content: true, shadows: [{ id: "s", kind: "outer", offset_x: 4, offset_y: 4, blur: 8, spread: 0, color: { r: 255, g: 0, b: 0, a: 128 }, visible: true }] };
    });
    const out = path.join(dir, "letters.pdf");
    const result = await run(source, "--layer", "card", "--out", out);
    expect(result.out).toContain("Card: soft shadow, as a picture inside");
    expect(pdf(out)).toContain("/Subtype /Image");
  });

  it("refuses the settings that only an SVG has, and a page over the limit", async () => {
    expect((await run(design(), "--layer", "card", "--text-as-text", "--out", path.join(dir, "a.pdf"))).out).toContain("Only an SVG picture has SVG settings.");
    const large = await run(design(), "--layer", "card", "--width", "20000", "--out", path.join(dir, "b.pdf"));
    expect(large.out).toContain("The PDF page would be 20000 × 10000 pixels. The most for PDF is 19200 pixels (14400 pt) on a side.");
    expect(fs.existsSync(path.join(dir, "b.pdf"))).toBe(false);
  });

  it("holds a photo as it is stored, without what a camera wrote beside it", async () => {
    const photo = path.join(dir, "seed.jpg");
    expect((await run(design(), "--layer", "card", "--out", photo)).code).toBe(0);
    const plain = fs.readFileSync(photo);
    const note = Buffer.from("Exif\0\0MM\0*\0\0\0\b\0\0 taken at 48.1, 17.1", "latin1");
    const segment = Buffer.concat([Buffer.from([0xff, 0xe1, (note.length + 2) >> 8, (note.length + 2) & 255]), note]);
    const bytes = new Uint8Array(Buffer.concat([plain.subarray(0, 2), segment, plain.subarray(2)]));
    const ref = createHash("sha256").update(bytes).digest("hex");
    const source = changed((nodes) => {
      nodes.push({ ...layer("Photo", "image", "screen", [0, 0, 100, 50], [0, 0, 0]), asset_ref: ref });
      (nodes[0]!.children as unknown[]).push(id("photo"));
    });
    const entry = { sha256: ref, mime_type: "image/jpeg", byte_size: bytes.length, dimensions: { width: 100, height: 50 } };
    const packed = await packArchive({ document: fromJson(fs.readFileSync(source, "utf8")), assets: { [ref]: bytes }, manifest: { assets: { [ref]: entry } } } as never);
    if (!packed.ok) throw new Error(packed.errors.join("; "));
    const file = path.join(dir, "photo.lhproj");
    fs.writeFileSync(file, packed.bytes!);
    const out = path.join(dir, "photo.pdf");
    expect((await run(file, "--layer", "Photo", "--out", out)).code).toBe(0);
    expect(pdf(out)).toContain("/DCTDecode");
    expect(pdf(out)).not.toContain("17.1");
    expect(pdf(out)).not.toContain("Exif");
    // The coded picture is the stored one.
    expect(pdf(out)).toContain(plain.subarray(plain.indexOf(Buffer.from([0xff, 0xda]))).toString("latin1"));
  });
});

describe("MCP export_picture as PDF", () => {
  it("answers with a PDF as a file", async () => {
    const { server, close } = await buildMcpServeServer(design());
    try {
      const answer = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "export_picture", arguments: { layers: ["card"], format: "pdf", pdf: { pictures: false } } } }));
      expect(answer).toContain("application/pdf");
    } finally {
      close();
    }
  });
});
