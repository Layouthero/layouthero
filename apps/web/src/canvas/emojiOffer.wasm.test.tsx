// V5-E03: "Draw emoji" wherever the canvas reports a missing emoji. The engine names the layers inside an
// instance by ids of its own, and a text from a variable is not the one stored on the layer.
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PINNED_FONT_ID, type Document, type Node } from "@layouthero/core";
import { openRustRenderer, type RendererDiagnostic } from "@layouthero/renderer";
import { MissingGlyphNotice } from "./MissingGlyphNotice.tsx";
import { resetLocaleCacheForTests } from "../i18n/index.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

const WASM = path.join(__dirname, "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");

const id = (value: string) => ({ value });
const text = (name: string, characters: string, extra: Partial<Node> = {}): Node =>
  makeSurfaceNode(name, { kind: "text", text: { characters, font_size: 16, font_id: PINNED_FONT_ID }, ...extra });

/** A component whose label holds `label`, placed once with `overrides`. */
function placed(label: string, overrides: Record<string, unknown> = {}): Document {
  const root = makeSurfaceNode("root", { kind: "frame", children: [id("label")] });
  const document = makeSurfaceDocument([makeSurfaceNode("inst", { kind: "instance", name: "Chip 1", component_ref: id("chip"), overrides, paint: { kind: "none" } })]);
  document.components = [{ id: id("chip"), name: "Chip", root_node_id: id("root"), nodes: [root, text("label", label, { parent_id: id("root") })], overrides_whitelist: ["label.text.characters"], variant_axes: [], variants: [] }] as unknown as Document["components"];
  return document;
}

function variable(): Document {
  const document = makeSurfaceDocument([text("bound", "Done", { name: "Status", token_bindings: { characters: id("v") } } as unknown as Partial<Node>)]);
  document.tokens = [{ id: id("v"), name: "status", kind: { kind: "text" }, value: "✅ Done" }] as unknown as Document["tokens"];
  return document;
}

async function reported(document: Document): Promise<RendererDiagnostic[]> {
  const engine = await openRustRenderer(new Uint8Array(fs.readFileSync(WASM)));
  try {
    return [...engine.projectShapes(document, 200, 100).diagnostics];
  } finally {
    engine.dispose();
  }
}

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});
afterEach(cleanup);

describe.skipIf(!fs.existsSync(WASM))("the offer to draw emoji, from the engine's report", () => {
  it.each([
    ["the content of an instance", placed("Hi 😀"), "inst", "Chip 1"],
    ["an override of an instance", placed("Hi", { "label.text.characters": "Hi 😀" }), "inst", "Chip 1"],
    ["a text from a variable", variable(), "bound", "Status"],
  ])("is there for %s", async (_, document, layer, name) => {
    const diagnostics = await reported(document);
    const draw = vi.fn();
    const show = vi.fn();
    render(<MissingGlyphNotice page={document.manifest.pages[0]!} diagnostics={diagnostics} onShow={show} document={document} onDrawEmoji={draw} />);
    expect(screen.getByRole("status")).toHaveTextContent(`Warstwa: ${name}.`);
    expect(screen.getByRole("status")).not.toHaveTextContent("Zmieni też");
    fireEvent.click(screen.getByRole("button", { name: "Pokaż warstwę" }));
    expect(show).toHaveBeenCalledWith(layer);
    fireEvent.click(screen.getByRole("button", { name: "Rysuj emoji" }));
    expect(draw).toHaveBeenCalledTimes(1);
  });
});
