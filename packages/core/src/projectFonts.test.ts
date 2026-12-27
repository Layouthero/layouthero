// Fonts of a project (`fonts.project.1`): the list in the document, the faces it offers and the commands.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  LICENSE_NOT_STATED,
  allFamilies,
  computeRequiredFeatures,
  drawnFace,
  familyFaces,
  createOwnerActor,
  familyForNewFont,
  fromJson,
  parseId,
  parseProjectFace,
  projectFace,
  projectFaceId,
  projectFontsError,
  toJson,
  type Document,
  type Node,
  type Operation,
  type ProjectFont,
} from "./index";

const sha = (byte: string): string => byte.repeat(32);

function font(byte: string, family: string, weight = 400): ProjectFont {
  return { sha256: sha(byte), family, name: "box.ttf", weight, license: LICENSE_NOT_STATED, source: { kind: "file" } };
}

function textNode(id: string, fontId: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, text: { characters: "A", font_size: 14, font_id: fontId }, ...extra,
  };
}

function makeDoc(extra: Partial<Document> = {}): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "Fonts",
      created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page"), name: "Main", nodes: [], ordered_root_ids: [] }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [],
    ...extra,
  };
}

function withLayers(nodes: Node[], extra: Partial<Document> = {}): Document {
  const document = makeDoc(extra);
  document.manifest.pages[0] = { ...document.manifest.pages[0]!, nodes, ordered_root_ids: nodes.map((node) => node.id) };
  return document;
}

const store = (document: Document) => new DocumentStore({ document, defaultActor: createOwnerActor("owner") });

function apply(target: DocumentStore, ...operations: Operation[]) {
  return target.applyBatch({ expected_revision: target.getRevision(), operations });
}

describe("what needs fonts.project.1", () => {
  const needs = (document: unknown) => computeRequiredFeatures(document).includes("fonts.project.1");
  const face = projectFaceId(sha("aa"), 400);

  it("is a listed font, and a project face named by a layer, a component or a library release", () => {
    expect(needs(makeDoc())).toBe(false);
    expect(needs(withLayers([textNode("t", "inter-bold-4.0")]))).toBe(false);
    expect(needs(makeDoc({ fonts: [font("aa", "Box Sans")] }))).toBe(true);
    const node = textNode("t", face);
    expect(needs(withLayers([node]))).toBe(true);
    const component = { id: parseId("c"), name: "Card", nodes: [node] };
    expect(needs({ ...makeDoc(), components: [component] })).toBe(true);
    expect(needs({ ...makeDoc(), library: { releases: [{ version: "1.0.0", components: [component] }] } })).toBe(true);
  });

  it("is written into the stored form, and the document reads back with its list", () => {
    const written = toJson(makeDoc({ fonts: [font("aa", "Box Sans")] }));
    expect(JSON.parse(written).manifest.required_features).toContain("fonts.project.1");
    expect(fromJson(written).fonts).toEqual([font("aa", "Box Sans")]);
    expect(toJson(makeDoc())).not.toContain("fonts");
  });
});

describe("faces of project fonts", () => {
  const flex = { ...font("cc", "Box Flex"), weight_range: [300, 800] as [number, number] };
  const fonts = [font("aa", "Box Sans"), font("bb", "Box Sans", 700), flex];

  // The engine accepts exactly these too (`parse_project_face` in project_fonts.rs).
  it("reads a weight of one to four digits and nothing else", () => {
    const sha = "ab".repeat(32);
    const weight = (written: string) => parseProjectFace(`font:${sha}@${written}`)?.weight;
    expect([weight("400"), weight("0400")]).toEqual([400, 400]);
    for (const refused of ["+400", "00400", "", " 400", "400 ", "-1", "0", "1001"]) expect(weight(refused), refused).toBeUndefined();
  });

  it("takes the nearest weight of the family, halfway the heavier one", () => {
    expect(projectFace(fonts, " box sans ", 300)?.id).toBe(projectFaceId(sha("aa"), 400));
    expect(projectFace(fonts, "Box Sans", 550)?.id).toBe(projectFaceId(sha("bb"), 700));
    expect(projectFace(fonts, "Box Flex", 650)?.id).toBe(projectFaceId(sha("cc"), 650));
    expect(projectFace(fonts, "Box Flex", 100)?.weight).toBe(300);
    expect(projectFace(fonts, "Inter", 400)).toBeUndefined();
  });

  it("draws a text with the file its layer or its style names", () => {
    const own = { font_id: projectFaceId(sha("aa"), 400) };
    expect(drawnFace(own, null, fonts)).toMatchObject({ id: own.font_id, family: "Box Sans", weight: 400 });
    expect(drawnFace(undefined, { font_family: "box sans", font_weight: 700 }, fonts)?.id).toBe(projectFaceId(sha("bb"), 700));
    // A family that is not there keeps the face of the layer; a file that is not listed draws nothing.
    expect(drawnFace(own, { font_family: "Georgia", font_weight: 400 }, fonts)?.id).toBe(own.font_id);
    expect(drawnFace({ font_id: projectFaceId(sha("dd"), 400) }, null, fonts)).toBeUndefined();
  });

  it("offers every family, each with the weights its files really have", () => {
    expect(familyFaces("Box Sans", fonts).map((face) => [face.weight, face.style])).toEqual([[400, "Regular"], [700, "Bold"]]);
    expect(familyFaces("Box Flex", fonts).map((face) => face.weight)).toEqual([300, 400, 500, 600, 700, 800]);
    expect(allFamilies(fonts)).toEqual(["Inter", "Noto Sans Hebrew", "Amiri", "Box Flex", "Box Sans"]);
  });

  it("names a new family so that it cannot be taken for a bundled one", () => {
    expect(familyForNewFont("Inter", "x.ttf", false)).toBe("Inter (project)");
    expect(familyForNewFont("Box Sans", "x.ttf", true)).toBe("Box Sans Italic");
    expect(familyForNewFont("", "my_face.ttf", false)).toBe("my_face");
    expect(familyForNewFont('a"; }', "x.ttf", false)).toBe("a");
  });
});

describe("the list of fonts in the document", () => {
  it("is absent when empty, so an old document keeps its bytes", () => {
    const text = toJson(makeDoc());
    expect(text).not.toContain('"fonts"');
    expect(toJson(fromJson(text))).toBe(text);
    expect(toJson(makeDoc({ fonts: [] }))).toBe(text);
  });

  it("is read back as written, from a file or from Google Fonts", () => {
    const fonts: ProjectFont[] = [
      font("aa", "Box Sans"),
      { ...font("bb", "Box Flex"), weight_range: [100, 900], source: { kind: "google_fonts", commit: "0".repeat(40), path: "ofl/box/Box.ttf" } },
    ];
    expect(fromJson(toJson(makeDoc({ fonts }))).fonts).toEqual(fonts);
  });

  it("is refused when it cannot be drawn as written", () => {
    const refused = (change: Record<string, unknown>) => projectFontsError([{ ...font("aa", "Box Sans"), ...change }]);
    expect(projectFontsError([font("aa", "Box Sans")])).toBeUndefined();
    expect(refused({ sha256: "AA".repeat(32) })).toContain("sha256");
    expect(refused({ family: "Inter" })).toContain("family");
    expect(refused({ family: "Amiri" })).toContain("family");
    expect(refused({ family: 'a"; }' })).toContain("family");
    expect(refused({ weight: 1001 })).toContain("weight");
    expect(refused({ weight_range: [500, 900] })).toContain("weight_range");
    expect(refused({ license: "a\nb" })).toContain("license");
    expect(refused({ source: { kind: "google_fonts", commit: "0".repeat(40), path: "ofl/../x" } })).toContain("source");
    expect(refused({ extra: 1 })).toContain("document.fonts[0]");
    expect(projectFontsError([font("aa", "Box Sans"), font("aa", "Box Two")])).toContain("repeats");
    expect(projectFontsError([font("aa", "Box Sans"), font("bb", "box sans")])).toContain("weight");
  });
});

describe("font commands", () => {
  it("adds, states a licence and removes, each undoable", () => {
    const target = store(makeDoc());
    const before = structuredClone(target.getDocument().manifest.pages);
    expect(apply(target, { kind: "AddProjectFont", font: font("aa", "Box Sans") }).ok).toBe(true);
    expect(target.getDocument().fonts).toHaveLength(1);
    expect(apply(target, { kind: "SetProjectFontLicense", sha256: sha("aa"), license: "  SIL OFL 1.1 " }).ok).toBe(true);
    expect(target.getDocument().fonts![0]!.license).toBe("SIL OFL 1.1");
    expect(apply(target, { kind: "SetProjectFontLicense", sha256: sha("aa"), license: "  " }).ok).toBe(true);
    expect(target.getDocument().fonts![0]!.license).toBe("not stated");
    expect(apply(target, { kind: "RemoveProjectFont", sha256: sha("aa") }).ok).toBe(true);
    expect(target.getDocument().fonts).toBeUndefined();
    expect(target.undo().ok).toBe(true);
    expect(target.getDocument().fonts).toHaveLength(1);
    for (let step = 0; step < 3; step += 1) expect(target.undo().ok).toBe(true);
    expect(target.getDocument().fonts).toBeUndefined();
    expect(target.getDocument().manifest.pages).toEqual(before);
    expect(target.redo().ok).toBe(true);
    expect(target.getDocument().fonts).toHaveLength(1);
  });

  it("refuses a second file for a weight and a font that is not there", () => {
    const target = store(makeDoc({ fonts: [font("aa", "Box Sans")] }));
    expect(apply(target, { kind: "AddProjectFont", font: font("bb", "Box Sans") }).ok).toBe(false);
    expect(apply(target, { kind: "RemoveProjectFont", sha256: sha("bb") }).ok).toBe(false);
    expect(apply(target, { kind: "SetProjectFontLicense", sha256: sha("bb"), license: "x" }).ok).toBe(false);
    expect(target.getRevision()).toBe(1);
  });

  it("does not remove a font that is in use, and says where", () => {
    const style = {
      id: parseId("ty"), name: "Heading", kind: { kind: "typography" as const }, alias: null,
      value: { font_family: "Box Sans", font_size: 20, line_height: 24, font_weight: 700 },
    };
    const layer = textNode("title", projectFaceId(sha("aa"), 400));
    const target = store(withLayers([layer], { tokens: [style], fonts: [font("aa", "Box Sans"), font("bb", "Box Two")] }));
    const refused = apply(target, { kind: "RemoveProjectFont", sha256: sha("aa") });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.code).toBe("FONT_IN_USE");
    expect(refused.error.details).toEqual({ layers: [{ id: "title", name: "title" }], styles: [{ id: "ty", name: "Heading" }] });
    expect(target.getDocument().fonts).toHaveLength(2);
    expect(apply(target, { kind: "RemoveProjectFont", sha256: sha("bb") }).ok).toBe(true);
  });
});

describe("a font that only a variable names is in use", () => {
  const variable = (id: string, kind: "text" | "number", value: string | number, dark?: string | number): Operation => ({
    kind: "CreateToken",
    token: { id: parseId(id), name: id, kind: { kind }, value, alias: null, ...(dark === undefined ? {} : { modes: { dark } }) },
  });
  const bind = (node: string, property: "font_family" | "font_weight", token: string): Operation =>
    ({ kind: "BindToken", node_id: parseId(node), property, token_id: parseId(token) });
  const fonts = [font("aa", "Box Sans"), font("bb", "Box Sans", 700), font("cc", "Box Spare")];
  const made = (document: Document, ...operations: Operation[]): DocumentStore => {
    const target = store(document);
    for (const operation of operations) {
      const result = apply(target, operation);
      if (!result.ok) throw new Error(`${operation.kind}: ${result.error.message}`);
    }
    return target;
  };
  /** The names of the layers that keep the file `byte`; null: nothing does and it is removed. */
  const keeps = (target: DocumentStore, byte: string): string[] | null => {
    const result = apply(target, { kind: "RemoveProjectFont", sha256: sha(byte) });
    if (result.ok) return null;
    expect(result.error.code).toBe("FONT_IN_USE");
    return (result.error.details as { layers: { name: string }[] }).layers.map((layer) => layer.name);
  };
  const plain = () => withLayers([textNode("title", "inter-regular-4.0")], { fonts });

  it("by the family of a layer, also when only the dark theme names it", () => {
    for (const family of [variable("v-family", "text", "Box Sans"), variable("v-family", "text", "Inter", "Box Sans")]) {
      const target = made(plain(), family, bind("title", "font_family", "v-family"));
      expect(keeps(target, "aa")).toEqual(["title"]);
      expect(keeps(target, "cc")).toBeNull();
    }
  });

  it("by the weight of a layer set in that family", () => {
    const target = made(withLayers([textNode("title", projectFaceId(sha("aa"), 400))], { fonts }), variable("v-bold", "number", 700), bind("title", "font_weight", "v-bold"));
    expect(keeps(target, "bb")).toEqual(["title"]);
  });

  const chip = [
    { ...textNode("chip-root", "inter-regular-4.0"), kind: "frame" as const, text: undefined, children: [parseId("chip-label")] },
    textNode("chip-label", projectFaceId(sha("aa"), 400), { parent_id: parseId("chip-root") }),
  ];
  const withChip: Operation[] = [
    { kind: "CreateComponent", component: { id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"), nodes: chip, overrides_whitelist: ["chip-label.token_bindings.font_family", "chip-label.token_bindings.font_weight"] } },
    { kind: "CreateInstance", id: parseId("chip-use"), component_id: parseId("chip"), page_id: parseId("page") },
  ];
  const set = (property: string, token: string): Operation =>
    ({ kind: "SetOverride", instance_id: parseId("chip-use"), key: `chip-label.token_bindings.${property}`, value: { token_id: token } });

  it("by a family or a weight that an instance sets", () => {
    const family = made(withLayers([], { fonts }), ...withChip, variable("v-family", "text", "Box Spare"), set("font_family", "v-family"));
    expect(keeps(family, "cc")).toEqual(["Chip Instance"]);
    const weight = made(withLayers([], { fonts }), ...withChip, variable("v-bold", "number", 700), set("font_weight", "v-bold"));
    expect(keeps(weight, "bb")).toEqual(["Chip Instance"]);
    expect(keeps(weight, "cc")).toBeNull();
  });

  it("by the family of a component layer and of a published release of it", () => {
    const target = made(
      withLayers([], { fonts }),
      withChip[0]!, variable("v-family", "text", "Box Spare"), bind("chip-label", "font_family", "v-family"),
      { kind: "PublishLibraryRelease", version: "1.0.0" },
    );
    expect(keeps(target, "cc")).toContain("chip-label");
    expect(apply(target, { kind: "BindToken", node_id: parseId("chip-label"), property: "font_family", token_id: null }).ok).toBe(true);
    expect(keeps(target, "cc")).toContain("chip-label");
  });
});
