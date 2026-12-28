// V5-F14: what "Assets" hands over: the files of the export rows, the icons and the pictures a design shows, each
// once, with safe names, and nothing of a hidden, private or confidential layer.
import { describe, expect, it } from "vitest";
import { parseId, planExportAll, type Component, type Document, type Node } from "@layouthero/core";
import { listAssets, planHandOver } from "./assetPlan";

const id = (value: string) => parseId(value);
const node = (kind: Node["kind"], name: string, [x, y, width, height]: number[], extra: Partial<Node> = {}): Node => ({
  id: id(name), kind, name, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: x!, y: y!, width: width!, height: height!, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
  paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  ...extra,
});
const frame = (name: string, box: number[], children: Node[], extra: Partial<Node> = {}): Node[] => {
  const top = node("frame", name, box, { paint: { kind: "none" }, children: children.map((child) => child.id), ...extra });
  return [top, ...children.map((child) => ({ ...child, parent_id: child.parent_id ?? top.id }))];
};
const sha = (letter: string) => letter.repeat(64);
const image = (name: string, asset: string, extra: Partial<Node> = {}) => node("image", name, [0, 0, 100, 80], { asset_ref: asset, ...extra });
const filled = (name: string, asset: string, visible = true) =>
  node("rect", name, [0, 0, 100, 80], { surface: { fills: [{ id: "f", visible, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: asset, status: "ok" } }] } });
const icon = (name: string, box: number[] = [0, 0, 24, 24], extra: Partial<Node> = {}) => frame(name, box, [node("rect", `${name}-shape`, [2, 2, 20, 20])], extra);

function documentOf(nodes: Node[], more: { areas?: unknown[]; components?: Component[] } = {}): Document {
  return {
    manifest: {
      format_version: 1, document_id: id("doc"), project_id: id("project"), title: "Shop", required_features: [],
      created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{ id: id("home"), name: "Home", ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id), nodes, ...(more.areas ? { export_areas: more.areas } : {}) }],
    },
    tokens: [],
    components: more.components ?? [],
  } as unknown as Document;
}
const named = (document: Document) => listAssets(document).map((item) => `${item.kind}:${item.name}`);

describe("the list of assets", () => {
  it("holds export rows, small frames of shapes as found icons, and each picture once", () => {
    const document = documentOf(
      [
        node("rect", "card", [0, 0, 100, 60], { export_settings: [{}] }),
        ...icon("close"),
        image("photo", sha("a")),
        image("photo again", sha("a")),
        filled("banner", sha("b")),
      ],
      { areas: [{ id: id("area"), name: "Corner", rect: { x: 0, y: 0, width: 10, height: 10 }, export_settings: [{}] }] },
    );
    expect(named(document)).toEqual(["export:card", "export:Corner", "icon:close", "picture:photo", "picture:banner"]);
    const items = listAssets(document);
    expect(items.find((item) => item.kind === "icon")).toMatchObject({ found: true, width: 24, height: 24 });
    expect(items.find((item) => item.name === "photo")).toMatchObject({ asset_ref: sha("a"), uses: 2 });
  });

  it("takes for an icon only what is small and holds shapes alone", () => {
    const document = documentOf([
      ...icon("edge", [0, 0, 64, 64]),
      ...icon("wide", [0, 0, 65, 24]),
      ...frame("with text", [0, 0, 24, 24], [node("rect", "r", [0, 0, 4, 4]), node("text", "label", [0, 0, 20, 10])]),
      ...frame("with picture", [0, 0, 24, 24], [image("tiny", sha("c"), { geometry: { x: 0, y: 0, width: 8, height: 8, rotation: 0 } })]),
      ...frame("empty", [0, 0, 24, 24], []),
      node("rect", "one shape", [0, 0, 16, 16]),
    ]);
    expect(named(document)).toEqual(["icon:edge", "picture:tiny"]);
  });

  it("leaves out hidden, private and confidential layers, with all they hold and show", () => {
    const document = documentOf([
      node("rect", "hidden rows", [0, 0, 10, 10], { visible: false, export_settings: [{}] }),
      node("rect", "private rows", [0, 0, 10, 10], { semantic_role: "private", export_settings: [{}] }),
      ...icon("hidden icon", [0, 0, 24, 24], { visible: false }),
      ...icon("secret icon", [0, 0, 24, 24], { semantic_role: "confidential" }),
      image("secret photo", sha("a"), { semantic_role: "private" }),
      image("hidden photo", sha("b"), { visible: false }),
      image("faded photo", sha("c"), { opacity: 0 }),
      filled("hidden fill", sha("d"), false),
      ...frame("private frame", [0, 0, 200, 200], [image("in private", sha("e"))], { semantic_role: "private" }),
      ...frame("hidden frame", [0, 0, 200, 200], [image("in hidden", sha("f"))], { visible: false }),
    ]);
    expect(named(document)).toEqual([]);
  });

  it("puts private and confidential layers in a person's own list, marked, and keeps the names others get", () => {
    const document = documentOf([
      image("hidden photo", sha("b"), { visible: false }),
      // The same picture twice: it is called after the layer that is not private.
      image("secret copy", sha("a"), { semantic_role: "private" }),
      image("photo", sha("a")),
      ...icon("secret icon", [0, 0, 24, 24], { semantic_role: "confidential" }),
      ...frame("private frame", [0, 0, 200, 200], [image("in private", sha("e"))], { semantic_role: "private" }),
      node("rect", "private rows", [0, 0, 10, 10], { semantic_role: "private", export_settings: [{}] }),
    ]);
    const own = listAssets(document, { withPrivate: true });
    expect(own.map((item) => `${item.kind}:${item.name}${item.private ? " (private)" : ""}`)).toEqual([
      "export:private rows (private)", "icon:secret icon (private)", "picture:photo", "picture:in private (private)",
    ]);
    expect(own.find((item) => item.name === "photo")).toMatchObject({ uses: 2 });
    expect(planHandOver(document, { withPrivate: true }).files.map((file) => file.path)).toEqual([
      "private_rows.png", "icons/secret_icon.svg", "pictures/photo.png", "pictures/in_private.png",
    ]);
    // Without the choice, as for an agent and the command line.
    expect(named(document)).toEqual(["picture:photo"]);
    expect(planHandOver(document).files.map((file) => file.path)).toEqual(["pictures/photo.png"]);
  });

  it("gives one file for an icon used many times through one component, and another for one that differs", () => {
    const template = [...icon("star-root", [0, 0, 24, 24])];
    const component = { id: id("star"), name: "Star", root_node_id: id("star-root"), nodes: template, overrides_whitelist: ["star-root-shape.opacity"] } as unknown as Component;
    const instance = (name: string, x: number, extra: Partial<Node> = {}) => node("instance", name, [x, 0, 24, 24], { paint: { kind: "none" }, component_ref: id("star"), ...extra });
    const document = documentOf(
      [instance("first", 0), instance("second", 40), instance("faded", 80, { overrides: { "star-root-shape.opacity": 0.5 } })],
      { components: [component] },
    );
    const items = listAssets(document);
    expect(items.map((item) => [item.name, item.uses])).toEqual([["Star", 2], ["Star", 1]]);
    expect(planHandOver(document).files.map((file) => file.path)).toEqual(["icons/Star.svg", "icons/Star-2.svg"]);
  });
});

describe("the files handed over", () => {
  const design = () =>
    documentOf([
      node("rect", "icons/card", [0, 0, 100, 60], { export_settings: [{}, { size: { by: "scale", value: 2 }, suffix: "@2x" }] }),
      ...icon("close"),
      ...icon("CON", [40, 0, 24, 24]),
      image("../../etc/passwd", sha("a")),
      image("Photo", sha("b")),
      image("photo", sha("c")),
      image("PHOTO", sha("d")),
    ]);
  const bytesOf = (asset: string) => (asset === sha("c") ? "jpg" : "png");

  it("names them safely: rows as Export all does, icons as SVG, pictures with the ending of their bytes", () => {
    const document = design();
    const plan = planHandOver(document, { extensionOf: bytesOf });
    expect(plan.files.map((file) => file.path)).toEqual([
      "icons/card.png",
      "icons/card@2x.png",
      "icons/close.svg",
      "icons/CON_.svg",
      "pictures/etc/passwd.png",
      "pictures/Photo.png",
      "pictures/photo.jpg",
      // A disk without letter case holds Photo.png and PHOTO.png for one file.
      "pictures/PHOTO-2.png",
    ]);
    expect(plan.files.slice(0, 2).map((file) => file.path)).toEqual(planExportAll(document).map((entry) => entry.path));
    for (const file of plan.files) expect(file.path).not.toMatch(/(^|\/)\.\.?(\/|$)|^\//);
  });

  it("keeps the name of a file whatever else is chosen, and takes the chosen format and size", () => {
    const document = design();
    const items = listAssets(document);
    const photo = items.find((item) => item.name === "photo")!;
    const close = items.find((item) => item.name === "close")!;
    const plan = planHandOver(document, {
      extensionOf: bytesOf,
      only: new Set([photo.key, close.key]),
      rows: new Map([[close.key, [{ size: { by: "scale", value: 2 }, suffix: "@2x" }]]]),
    });
    expect(plan.files.map((file) => file.path)).toEqual(["icons/close@2x.png", "pictures/photo.jpg"]);
    expect(plan.files.map((file) => file.original)).toEqual([undefined, sha("c")]);
  });
});

// The person who owns the file gets what their picture export draws: private and confidential layers too, marked, and
// no hidden one. Everyone else gets neither.
describe("the list of a person", () => {
  const secret = { semantic_role: "private" } as const;
  const design = () =>
    documentOf([
      node("rect", "open", [0, 0, 10, 10], { export_settings: [{}] }),
      node("rect", "mine", [20, 0, 10, 10], { ...secret, export_settings: [{}] }),
      ...icon("seal", [0, 0, 24, 24], { semantic_role: "confidential" }),
      image("Photo", sha("a"), secret),
      image("photo", sha("b")),
      image("face", sha("c"), secret),
      image("same face", sha("c")),
      ...frame("board", [0, 0, 200, 200], [node("rect", "inner", [0, 0, 10, 10], secret)], { export_settings: [{}] }),
      image("gone", sha("d"), { visible: false }),
      node("rect", "hidden rows", [0, 0, 10, 10], { visible: false, export_settings: [{}] }),
    ]);

  it("holds private and confidential layers with a mark, also in what shows one, and no hidden layer", () => {
    expect(listAssets(design(), "person").map((item) => [item.kind, item.name, item.mark])).toEqual([
      ["export", "open", undefined],
      ["export", "mine", "private"],
      ["export", "board", "private"],
      ["icon", "seal", "confidential"],
      ["picture", "Photo", "private"],
      ["picture", "photo", undefined],
      // A picture that a layer for everyone shows too goes by that layer, as it does for an agent.
      ["picture", "same face", undefined],
    ]);
  });

  it("names what everyone gets as an agent's list names it, and gives an agent nothing marked", () => {
    const forPerson = planHandOver(design(), { audience: "person" }).files.map((file) => file.path);
    expect(forPerson).toEqual(["open.png", "mine.png", "board.png", "icons/seal.svg", "pictures/Photo-2.png", "pictures/photo.png", "pictures/same_face.png"]);
    const forAgent = planHandOver(design()).files.map((file) => file.path);
    expect(forAgent).toEqual(["open.png", "board.png", "pictures/photo.png", "pictures/same_face.png"]);
    expect(listAssets(design()).every((item) => item.mark === undefined)).toBe(true);
  });
});
