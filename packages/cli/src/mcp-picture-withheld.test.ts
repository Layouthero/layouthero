// V5-F14 with V5-A01: in a picture made for an agent, a private or confidential layer is a flat grey box of its own
// size, without its content and effects, so the layout does not move. A person's own picture draws everything.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, type Document, type PictureRequest } from "@layouthero/core";
import { encodePng } from "@layouthero/export/src/tiles";
import { McpImage } from "@layouthero/mcp";
import { openRustRenderer } from "@layouthero/renderer";
import { buildMcpServeServer } from "./index";
import { encodersBeside, makePicture, pictureSource, pictureTool } from "./picture";
import { decodePng } from "./png";

vi.setConfig({ testTimeout: 60_000 });

const ENGINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const engine = () => openRustRenderer(new Uint8Array(fs.readFileSync(process.env.LAYOUTHERO_ENGINE_WASM ?? ENGINE)));
const encoders = encodersBeside(ENGINE);

const id = (value: string) => ({ value });
const GREY = [153, 153, 153, 255];
type Rgb = [number, number, number];
type Spec = { kind?: string; children?: string[]; role?: string; visible?: boolean; rgb?: Rgb } & Record<string, unknown>;

function layer(name: string, parent: string | null, [x, y, width, height]: number[], { kind = "rect", children = [], role, visible = true, rgb = [250, 220, 0], ...more }: Spec = {}) {
  return {
    id: id(name), kind, name: `${name} layer`, parent_id: parent ? id(parent) : null, children: children.map(id), visible, locked: false,
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: kind === "instance" ? { kind: "none" } : { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: role ?? null,
    geometry: { x, y, width, height, rotation: 0 }, ...more,
  };
}
const text = (characters: string) => ({ kind: "text", rgb: [0, 0, 0] as Rgb, text: { characters, font_size: 14, font_id: "inter-regular-4.0" } });
const shadow = (offset: number) => ({ id: "s", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: offset, offset_y: offset, color: { r: 0, g: 0, b: 0, a: 255 } });
const PICTURE = "a".repeat(64);

/** What differs between two versions of the design: everything here is inside withheld layers. */
interface Secrets {
  words: string;
  inner: string;
  colour: Rgb;
  far: number;
}
const FIRST: Secrets = { words: "Salary 100", inner: "Merger on Monday", colour: [200, 0, 0], far: 20 };
// Far enough that its shadows, and the child of the private group, would leave the board and grow the picture.
const SECOND: Secrets = { words: "Nothing at all", inner: "Lunch", colour: [0, 120, 0], far: 220 };

function design({ words, inner, far }: Secrets): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop",
      created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{
        id: id("home"), name: "Home", ordered_root_ids: [id("board")],
        export_areas: [{ id: id("top"), name: "Top", rect: { x: 0, y: 0, width: 200, height: 100 } }],
        nodes: [
          layer("board", null, [0, 0, 200, 260], { kind: "frame", rgb: [255, 255, 255], children: ["title", "words", "photo", "group", "badge", "hidden", "sealed"] }),
          layer("title", "board", [10, 10, 100, 20], text("Public title")),
          // Confidential text with a long shadow; private image; a private group with a child that leaves it.
          layer("words", "board", [10, 40, 90, 20], { ...text(words), role: "confidential", surface: { shadows: [shadow(far)] } }),
          layer("photo", "board", [110, 40, 40, 30], { kind: "image", role: "private", asset_ref: PICTURE }),
          layer("group", "board", [10, 120, 80, 40], { kind: "frame", role: "private", children: ["deep"], rgb: [10, 20, 30], surface: { shadows: [shadow(far)], blur: { kind: "layer", radius: far / 10 } } }),
          layer("deep", "group", [0, 0, 80 + far, 20], text(inner)),
          layer("badge", "board", [110, 120, 80, 40], { kind: "instance", component_ref: id("cmp-outer") }),
          layer("hidden", "board", [10, 200, 80, 20], { visible: false, ...text(words) }),
          // A whole instance, which counts as one however much is in it.
          layer("sealed", "board", [110, 190, 80, 40], { kind: "instance", component_ref: id("cmp-outer"), role: "confidential" }),
        ],
      }],
    },
    tokens: [],
    components: [
      {
        id: id("cmp-outer"), name: "Outer", root_node_id: id("outer"), overrides_whitelist: [],
        nodes: [
          layer("outer", null, [0, 0, 80, 40], { kind: "frame", rgb: [220, 220, 255], children: ["nest"] }),
          layer("nest", "outer", [0, 0, 80, 40], { kind: "instance", component_ref: id("cmp-inner") }),
        ],
      },
      {
        id: id("cmp-inner"), name: "Inner", root_node_id: id("inner"), overrides_whitelist: [],
        nodes: [
          layer("inner", null, [0, 0, 80, 40], { kind: "frame", rgb: [220, 255, 220], children: ["note"] }),
          layer("note", "inner", [20, 10, 40, 20], { ...text(inner), role: "private" }),
        ],
      },
    ],
  } as unknown as Document;
}

const images = new Map<string, Uint8Array>();
beforeAll(async () => {
  for (const secrets of [FIRST, SECOND]) {
    const rgba = new Uint8Array(4 * 4 * 4).map((_, at) => (at % 4 === 3 ? 255 : secrets.colour[at % 4]!));
    images.set(secrets.words, await encodePng(4, 4, (async function* () { yield rgba; })()));
  }
});
const assetsOf = (secrets: Secrets) => ({ [PICTURE]: images.get(secrets.words)! });

async function forAgent(secrets: Secrets, args: Record<string, unknown>, includeHidden = false, assets: Record<string, Uint8Array> = assetsOf(secrets)) {
  const tool = pictureTool({ document: () => design(secrets), assets: () => assets, engine, encoders, includeHidden });
  const made = await tool.handler(args, undefined as never);
  if (!(made instanceof McpImage)) throw new Error("no picture");
  const bytes = Buffer.from(made.data, "base64");
  return { bytes, info: made.info as { width: number; height: number; greyed?: number; hidden?: string[] }, ...decodePng(bytes) };
}
const pixel = (picture: { width: number; rgba: Uint8Array }, x: number, y: number) => Array.from(picture.rgba.subarray((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 4));

async function forPerson(secrets: Secrets, wanted: { layers?: string[]; area?: string }) {
  const document = design(secrets);
  const request = { ...pictureSource(document, wanted), format: "png", size: { by: "scale", value: 1 }, quality: 90, lossless: false, background: "transparent", resampling: "smooth", outside: true, frame_fill: true } as PictureRequest;
  const renderer = await engine();
  try {
    return await makePicture({ document, assets: assetsOf(secrets), engine: renderer, encoders, request });
  } finally {
    renderer.dispose();
  }
}

describe("a picture for an agent", () => {
  it("draws each private or confidential layer as a grey box of its own size and counts them", async () => {
    const picture = await forAgent(FIRST, { layers: ["board"] });
    expect([picture.width, picture.height]).toEqual([200, 260]);
    // The text, the image layer and the group, corner to corner; the note two components down.
    for (const [x, y] of [[10, 40], [99, 59], [110, 40], [149, 69], [10, 120], [89, 159], [130, 130], [169, 149], [110, 190], [189, 229]]) expect(pixel(picture, x!, y!), `${x},${y}`).toEqual(GREY);
    // Just outside them, the board and the component as they are: no shadow, no blur, no child that reaches out.
    for (const [x, y] of [[9, 40], [101, 61], [110, 72], [91, 130], [10, 162]]) expect(pixel(picture, x!, y!), `${x},${y}`).toEqual([255, 255, 255, 255]);
    expect(pixel(picture, 112, 122)).toEqual([220, 255, 220, 255]);
    expect(picture.info.greyed).toBe(5);
  });

  it("has the same bytes whatever the withheld layers hold", async () => {
    for (const args of [{ layers: ["board"] }, { layers: ["board"], scale: 2 }, { area: "Top" }, { area: "Top", width: 300 }, { layers: ["badge"] }]) {
      const first = await forAgent(FIRST, args);
      const second = await forAgent(SECOND, args);
      expect(first.bytes.equals(second.bytes), JSON.stringify(args)).toBe(true);
    }
    // A person's own picture draws everything, so it does change.
    for (const wanted of [{ layers: ["board"] }, { area: "Top" }]) {
      const first = await forPerson(FIRST, wanted);
      const second = await forPerson(SECOND, wanted);
      expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes)), JSON.stringify(wanted)).toBe(false);
    }
  });

  it("does not grow for a shadow of a withheld layer, and does not ask for what one needs", async () => {
    const area = await forAgent(SECOND, { area: "Top" });
    expect([area.width, area.height]).toEqual([200, 100]);
    const board = await forAgent(SECOND, { layers: ["board"] });
    expect([board.width, board.height]).toEqual([200, 260]);
    // The image of the private layer is not in the design: a person is told, an agent gets the grey box.
    const without = await forAgent(FIRST, { layers: ["board"] }, false, {});
    expect(without.info.greyed).toBe(5);
  });

  it("refuses a withheld layer chosen as the picture, as it refuses a layer that is not there", async () => {
    for (const ref of ["words", "words layer", "photo", "deep", "hidden layer", "sealed"]) {
      await expect(forAgent(FIRST, { layers: [ref] })).rejects.toThrow(`no layer is named ${ref}`);
      await expect(forAgent(FIRST, { layers: ["title", ref] })).rejects.toThrow(`no layer is named ${ref}`);
    }
    // The person's flag opens the hidden layer, which is then found and is still not drawn; it opens no private one.
    await expect(forAgent(FIRST, { layers: ["hidden"] }, true)).rejects.toThrow("The layer hidden layer is hidden.");
    const rest = await forAgent(FIRST, { layers: ["title", "hidden"] }, true);
    expect(rest.info.hidden).toEqual(["hidden layer"]);
    await expect(forAgent(FIRST, { layers: ["words"] }, true)).rejects.toThrow("no layer is named words");
    const title = await forAgent(FIRST, { layers: ["title"] });
    expect(title.info.greyed).toBeUndefined();
  });

  it("leaves nothing of them in an SVG: no words, no names, no ids, nothing lost about them", async () => {
    const inside = ["Salary", "Nothing at all", "Merger", "Lunch", "words layer", "photo layer", "group layer", "deep layer", "note layer", "sealed layer", PICTURE];
    const svg = async (secrets: Secrets, args: Record<string, unknown>) => {
      const tool = pictureTool({ document: () => design(secrets), assets: () => assetsOf(secrets), engine, encoders });
      const made = (await tool.handler({ format: "svg", ...args }, undefined as never)) as McpImage;
      return { text: Buffer.from(made.data, "base64").toString("utf8"), said: JSON.stringify(made.info) };
    };
    for (const text of ["outlines", "text"]) {
      for (const source of [{ layers: ["board"] }, { area: "Top" }]) {
        const args = { ...source, svg: { layer_ids: true, text } };
        const first = await svg(FIRST, args);
        const second = await svg(SECOND, args);
        expect(first.text).toBe(second.text);
        expect(inside.filter((word) => first.text.includes(word) || first.said.includes(word))).toEqual([]);
        expect(first.text).not.toMatch(/id="[^"]*(words|photo|group|deep|note|sealed)/);
        // The grey boxes are there, and the public layers keep their ids.
        expect(first.text).toContain('fill="#999999"');
        expect(first.text).toContain('id="board-layer"');
        expect(first.said).toContain('"greyed"');
      }
    }
    await expect(svg(FIRST, { layers: ["words"] })).rejects.toThrow("no layer is named words");
  });

  it("leaves nothing of them in a PDF: the same bytes whatever they hold", async () => {
    const pdf = async (secrets: Secrets, args: Record<string, unknown>) => {
      const tool = pictureTool({ document: () => design(secrets), assets: () => assetsOf(secrets), engine, encoders });
      const made = (await tool.handler({ format: "pdf", ...args }, undefined as never)) as McpImage;
      return { bytes: Buffer.from(made.data, "base64"), said: JSON.stringify(made.info) };
    };
    for (const source of [{ layers: ["board"] }, { area: "Top" }]) {
      const first = await pdf(FIRST, source);
      const second = await pdf(SECOND, source);
      expect(first.bytes.equals(second.bytes)).toBe(true);
      expect(["Salary", "words layer", "photo layer", PICTURE].filter((word) => first.said.includes(word))).toEqual([]);
      expect(first.said).toContain('"greyed"');
    }
  });

  it("is what `mcp serve` answers, with and without the flag for hidden layers", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-picture-withheld-"));
    try {
      for (const includeHidden of [false, true]) {
        const file = path.join(dir, `design-${includeHidden}.json`);
        fs.writeFileSync(file, JSON.stringify(design(FIRST)));
        const { server, close } = await buildMcpServeServer(file, undefined, false, includeHidden);
        try {
          const call = async (args: Record<string, unknown>) =>
            JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "export_picture", arguments: args } })))!);
          expect(JSON.parse((await call({ layers: ["board"] })).result.content[1].text).greyed).toBe(5);
          expect((await call({ layers: ["words"] })).error.message).toBe("no layer is named words");
        } finally {
          close();
        }
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

afterAll(() => images.clear());
