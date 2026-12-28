// V5-F14: `layouthero picture` writes one picture of a layer, a selection or an export area, with the real engine.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, packArchive, sha256Hex, type Document } from "@layouthero/core";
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
    expect((await run(file, "--out", out)).out).toContain("give layers or an export area");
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
    expect((await run(design(), "--layer", "card", "--out", path.join(dir, "card.gif"))).out).toContain("The format of a picture is png, jpg, webp or avif.");
  });
});

it("writes the shown layers of a choice and names the hidden one, whatever the format", async () => {
  const source = design();
  const stored = JSON.parse(fs.readFileSync(source, "utf8")) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
  Object.assign(stored.manifest.pages[0]!.nodes[2]!, { visible: false, name: "Twin" });
  fs.writeFileSync(source, JSON.stringify(stored));
  for (const format of ["png", "jpg", "webp", "avif"]) {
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

  it("refuses a picture too large for an answer before it draws, and says what is wrong", async () => {
    expect((await call({ layers: ["Screen"], width: 6000 })).error.message).toBe("The picture would be 6000 × 4000 pixels. This tool gives at most 16.7 megapixels; ask for a smaller size.");
    expect((await call({ layers: ["Nothing"] })).error.message).toBe("no layer is named Nothing");
    expect((await call({ layers: ["card"], scale: "2" })).error.message).toContain('"scale" must be of type number');
  });
});
