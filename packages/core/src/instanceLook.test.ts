import { defaultOverrideKeys } from "./componentSource";
import type { Node } from "./index";
import { describe, expect, it } from "vitest";
import { lookKeyEditable, lookKeyFor, lookSectionsForLayer } from "./instanceLook";

const component = {
  nodes: [
    { id: { value: "root" }, kind: "frame" },
    { id: { value: "label" }, kind: "text" },
    { id: { value: "pic" }, kind: "image" },
  ],
  overrides_whitelist: ["root.paint", "label.text.characters", "pic.paint", "pic.visible"],
};

describe("lookSectionsForLayer", () => {
  it("fits the sections to the kind of layer", () => {
    expect(lookSectionsForLayer(component, "label").map((section) => section.id)).toEqual(["text", "textSize", "textStyle", "fill", "stroke", "effects", "shown"]);
    expect(lookSectionsForLayer(component, "pic").map((section) => section.id)).toEqual(["fill", "stroke", "effects", "picture", "shown"]);
  });

  it("reads the allow rule: look keys follow paint, text follows text.characters", () => {
    const label = lookSectionsForLayer(component, "label");
    expect(label.find((section) => section.id === "text")).toMatchObject({ allowed: true, editable: true });
    expect(label.find((section) => section.id === "fill")).toMatchObject({ allowed: false, editable: false });
    expect(label.find((section) => section.id === "textStyle")).toMatchObject({ allowed: false });
  });

  it("a lock keeps a section off without taking its allow", () => {
    const locked = { ...component, locked_overrides: ["root.surface.fills", "pic.visible"] };
    expect(lookSectionsForLayer(locked, "root").find((section) => section.id === "fill")).toMatchObject({ allowed: true, locked: true, editable: false });
    expect(lookSectionsForLayer(locked, "pic").find((section) => section.id === "shown")).toMatchObject({ locked: true, editable: false });
    expect(lookSectionsForLayer(locked, "pic").find((section) => section.id === "picture")).toMatchObject({ editable: true });
  });

  it("names the full keys with the layer id", () => {
    expect(lookSectionsForLayer(component, "root").find((section) => section.id === "effects")?.fullKeys).toEqual([
      "root.surface.shadows", "root.surface.blur", "root.surface.more_blur", "root.effect_style",
    ]);
  });

  describe("size, alignment and spacing of a text", () => {
    const text = { root_node_id: { value: "root" }, nodes: [{ id: { value: "root" }, kind: "text" }, { id: { value: "word" }, kind: "text" }], overrides_whitelist: [] as string[] };
    const size = (owner: Parameters<typeof lookSectionsForLayer>[0], layer: string) => lookSectionsForLayer(owner, layer).find((section) => section.id === "textSize");

    it("are allowed one by one, so the section is on only with all of them", () => {
      const some = { ...text, overrides_whitelist: ["word.text.align"] };
      expect(size(some, "word")).toMatchObject({ allowed: false, editable: false });
      expect(lookKeyEditable(some, "word", "text.align")).toBe(true);
      expect(lookKeyEditable(some, "word", "text.font_size")).toBe(false);
      expect(lookKeyEditable({ ...some, locked_overrides: ["word.text.align"] }, "word", "text.align")).toBe(false);
      const short = { ...text, overrides_whitelist: ["text.align"] };
      expect(lookKeyEditable(short, "root", "text.align")).toBe(true);
      expect(lookKeyFor(short, "root", "text.align")).toBe("text.align");
    });

    it("may be changed on instances of a new component, on the main layer and inside", () => {
      const nodes = text.nodes.map((node) => ({ ...node, token_bindings: undefined })) as unknown as Node[];
      const made = { ...text, overrides_whitelist: defaultOverrideKeys(nodes, "root") };
      for (const layer of ["root", "word"]) expect(size(made, layer), layer).toMatchObject({ allowed: true, editable: true });
    });
  });

  describe("the language of the letters", () => {
    // As a component of 0.3.9 says it: the four values, not the language.
    const four = ["text.font_size", "text.align", "text.line_height", "text.letter_spacing"].map((key) => `word.${key}`);
    const word = (characters: string, language?: string) => ({
      root_node_id: { value: "root" },
      nodes: [{ id: { value: "word" }, kind: "text", text: { characters, ...(language ? { language } : {}) } }],
      overrides_whitelist: four,
    });
    const size = (owner: Parameters<typeof lookSectionsForLayer>[0]) => lookSectionsForLayer(owner, "word").find((section) => section.id === "textSize")!;

    it("is one of the values of the section", () => {
      expect(size(word("かな")).fullKeys).toContain("word.text.language");
    });

    it("leaves an older component on for Latin letters, and off until allowed where the letters need it", () => {
      expect(size(word("Word"))).toMatchObject({ allowed: true, editable: true });
      expect(size(word("かな"))).toMatchObject({ allowed: false });
      expect(size(word("Word", "ko"))).toMatchObject({ allowed: false });
      expect(size({ ...word("かな"), overrides_whitelist: [...four, "word.text.language"] })).toMatchObject({ allowed: true, editable: true });
    });
  });

  describe("the main layer, which a new component allows by the short key", () => {
    const made = {
      root_node_id: { value: "root" },
      nodes: [{ id: { value: "root" }, kind: "frame" }, { id: { value: "box" }, kind: "rect" }],
      overrides_whitelist: ["paint", "visible", "box.paint"],
    };
    const fill = (owner: Parameters<typeof lookSectionsForLayer>[0]) => lookSectionsForLayer(owner, "root").find((section) => section.id === "fill");

    it("may be changed, and its values are written with the short key", () => {
      expect(fill(made)).toMatchObject({ allowed: true, editable: true, fullKeys: ["paint", "surface.fills"] });
      expect(lookKeyFor(made, "box", "surface.fills")).toBe("box.surface.fills");
    });

    it("keeps the long key of a component that allows that one", () => {
      expect(fill({ ...made, overrides_whitelist: ["root.paint"] })).toMatchObject({ allowed: true, fullKeys: ["root.paint", "root.surface.fills"] });
      expect(fill({ ...made, overrides_whitelist: [] })).toMatchObject({ allowed: false });
    });

    it("is locked by either key", () => {
      for (const key of ["surface.fills", "root.surface.fills", "paint", "root.paint"]) {
        expect(fill({ ...made, locked_overrides: [key] }), key).toMatchObject({ allowed: true, locked: true, editable: false });
      }
    });
  });
});
