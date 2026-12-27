import { describe, expect, it } from "vitest";
import { parseId, type Document } from "@layouthero/core";
import { layersLeftOut } from "./leftOut.ts";

const layer = (id: string, name: string) => ({ id: parseId(id), name });
const document = {
  manifest: { pages: [{ nodes: [layer("a", "Screen"), layer("b", "Badge"), layer("c", "Use"), layer("d", "Note")] }] },
} as unknown as Document;
const said = (code: string, nodeId: string | null) => ({ code, nodeId, message: "" });
const box = (id: string, painted: boolean) => ({ id, painted, x: 0, y: 0, width: 1, height: 1 });
/** The two parts of a scene that are read. */
const seen = (scene: { nodes: ReturnType<typeof box>[]; diagnostics: ReturnType<typeof said>[] }) => scene as unknown as Parameters<typeof layersLeftOut>[1];

describe("layersLeftOut", () => {
  it("names a layer that the engine did not draw, once", () => {
    const scene = { nodes: [box("a", true), box("b", false)], diagnostics: [said("UNSUPPORTED_FIELD", "b"), said("UNSUPPORTED_ASSET", "b")] };
    expect(layersLeftOut(document, seen(scene))).toEqual([{ id: "b", name: "Badge" }]);
  });

  it("says nothing of a layer that is drawn, is hidden, or of a field of no layer", () => {
    const scene = {
      nodes: [box("a", true), box("b", false), box("d", true)],
      diagnostics: [
        // A text drawn without a field it cannot read.
        said("UNSUPPORTED_FIELD", "d"),
        said("UNSUPPORTED_FIELD", "b"),
        said("NOT_PAINTED_HIDDEN", "b"),
        said("UNSUPPORTED_FIELD", null),
        said("BLUR_PREVIEW_REDUCED", "a"),
      ],
    };
    expect(layersLeftOut(document, seen(scene))).toEqual([]);
  });

  it("names the instance when a part of it, or its whole component, is missing", () => {
    expect(layersLeftOut(document, seen({ nodes: [box("c", true)], diagnostics: [said("FONT_FILE_MISSING", "c__inner__label")] }))).toEqual([{ id: "c", name: "Use" }]);
    expect(layersLeftOut(document, seen({ nodes: [box("c", false)], diagnostics: [said("MISSING_SOURCE", "c")] }))).toEqual([{ id: "c", name: "Use" }]);
    // The instance is drawn: what was wrong with its variant or override took nothing away.
    expect(layersLeftOut(document, seen({ nodes: [box("c", true)], diagnostics: [said("INVALID_OVERRIDE", "c"), said("MISSING_SOURCE", "c")] }))).toEqual([]);
  });
});
