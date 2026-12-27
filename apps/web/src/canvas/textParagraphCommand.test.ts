import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  fontVerticalMetrics,
  parseId,
  textTrimOfFace,
  type Document,
  type Node,
} from "@layouthero/core";
import { drawnText, primeProjectFontMetrics } from "./textParagraphCommand.ts";
import { makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

const FIXTURE = path.resolve(process.cwd(), "../../packages/core/src/__fixtures__/fonts/box-regular.ttf");
const bytes = () => new Uint8Array(readFileSync(FIXTURE));
const SHA = createHash("sha256").update(bytes()).digest("hex");

const trimmedDocument = (): Document => {
  const node: Node = makeNode("a", "text", null, {
    text: { characters: "Hello", font_size: 20, line_height: 28, font_id: `font:${SHA}@400`, trim: "cap" },
  });
  const document = makeDsDoc({ components: [], nodes: [node] });
  document.fonts = [{ sha256: SHA, family: "Box Sans", name: "box-regular.ttf", weight: 400, license: "test", source: { kind: "file" } }];
  return document;
};

describe("the trim of a text in a font of the project", () => {
  it("comes from the file's metrics once they are read, and a second read changes nothing", () => {
    const document = trimmedDocument();
    const node = document.manifest.pages[0]!.nodes[0]!;
    expect(drawnText(document, node).trim).toBeUndefined();
    primeProjectFontMetrics(SHA, bytes());
    const metrics = fontVerticalMetrics(bytes());
    expect(metrics).toBeDefined();
    const wanted = textTrimOfFace(metrics!, 20, 28);
    expect(drawnText(document, node).trim).toEqual({ top: wanted.top, bottom: wanted.bottom });
    // Read once: priming again with another file does not move the trim.
    primeProjectFontMetrics(SHA, new Uint8Array(readFileSync(path.resolve(process.cwd(), "../../packages/core/src/__fixtures__/fonts/box-bold.ttf"))));
    expect(drawnText(document, node).trim).toEqual({ top: wanted.top, bottom: wanted.bottom });
  });

  it("stays untrimmed when the file cannot be read", () => {
    const other = "0".repeat(64);
    const node: Node = makeNode("b", "text", null, {
      text: { characters: "Hello", font_size: 20, line_height: 28, font_id: `font:${other}@400`, trim: "cap" },
    });
    const document = makeDsDoc({ components: [], nodes: [node] });
    document.fonts = [{ sha256: other, family: "Broken", name: "broken.ttf", weight: 400, license: "test", source: { kind: "file" } }];
    primeProjectFontMetrics(other, new Uint8Array([1, 2, 3]));
    expect(drawnText(document, node).trim).toBeUndefined();
  });
});
