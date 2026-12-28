import { describe, expect, it } from "vitest";
import { projectFaceId, type Operation } from "@layouthero/core";
import { appendSymbolOperation, newSymbolNode, symbolNameFor, type SymbolChoice } from "./symbolCommands.ts";
import { setLocale } from "../i18n/index.ts";
import { makeNode } from "./dsUi.fixture.tsx";

const SHA = "a".repeat(64);
const HOME: SymbolChoice = { codePoint: 0xe123, name: "arrow-right", sha256: SHA, weight: 400 };

describe("putting a symbol into a text", () => {
  it("appends to a text layer in the same face and keeps its runs", () => {
    const node = makeNode("t1", "text", null, {
      text: {
        characters: "Hi",
        font_size: 20,
        font_id: projectFaceId(SHA, 400),
        runs: [{ start: 0, end: 2, bold: true }],
      },
    });
    const operation = appendSymbolOperation(node, HOME);
    expect(operation).toEqual<Operation>({
      kind: "UpdateNode",
      id: node.id,
      patch: {
        text: {
          characters: `Hi${String.fromCodePoint(0xe123)}`,
          font_size: 20,
          font_id: projectFaceId(SHA, 400),
          runs: [{ start: 0, end: 2, bold: true }],
        },
      },
    });
  });

  it("does not touch a text in another face or a layer without text", () => {
    const other = makeNode("t2", "text", null, { text: { characters: "Hi", font_size: 20, font_id: "inter-regular-4.0" } });
    expect(appendSymbolOperation(other, HOME)).toBeNull();
    const rect = makeNode("r1", "rect", null, {});
    expect(appendSymbolOperation(rect, HOME)).toBeNull();
  });

  it("names a new layer by the symbol, and makes one at 24 px in the face", () => {
    expect(symbolNameFor(HOME)).toBe("arrow-right");
    setLocale("pl");
    expect(symbolNameFor({ codePoint: 0xe200 })).toBe("Znak U+E200");
    setLocale("en");
    expect(symbolNameFor({ codePoint: 0xe200 })).toBe("Symbol U+E200");
    const node = newSymbolNode({ codePoint: 0xe200, sha256: SHA, weight: 400 }, 10, 20);
    expect(node).toMatchObject({
      kind: "text",
      name: "Symbol U+E200",
      geometry: { x: 10, y: 20, width: 24, height: 32, rotation: 0 },
      size_mode: ["hug", "hug"],
      text: { characters: String.fromCodePoint(0xe200), font_size: 24, font_id: projectFaceId(SHA, 400) },
    });
    setLocale("pl");
  });
});
