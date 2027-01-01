import { describe, expect, it } from "vitest";
import { ADDED_FEATURES, addedFeaturesOf, type AddedFeature } from "./addedFeatures";
import { SUPPORTED_FORMAT_FEATURES, computeRequiredFeatures } from "./migrations";
import { PLANNED_FORMAT_FEATURES } from "./plannedFeatures";

// A made-up name, so that the three places are tested apart from any one feature.
const PROBE: AddedFeature = {
  name: "probe.1",
  node: (node) => node.probe === true,
  component: (component) => component.probe === true,
  document: (document) => document.probe === true,
};

const layer = (extra: Record<string, unknown>) => ({ id: "n", kind: "text", ...extra });
const releases = (component: Record<string, unknown>) => ({ library: { releases: [{ version: "1.0.0", components: [component] }] } });
const found = (document: unknown) => addedFeaturesOf(document, [PROBE]);

describe("features added since V4.0", () => {
  it("are detected on page layers, component layers and library release snapshots", () => {
    const node = layer({ probe: true });
    expect(found({ manifest: { pages: [{ nodes: [node] }] } })).toEqual(["probe.1"]);
    expect(found({ components: [{ nodes: [node] }] })).toEqual(["probe.1"]);
    expect(found(releases({ nodes: [node] }))).toEqual(["probe.1"]);
    expect(found({ components: [{ probe: true, nodes: [] }] })).toEqual(["probe.1"]);
    expect(found(releases({ probe: true, nodes: [] }))).toEqual(["probe.1"]);
    expect(found({ probe: true })).toEqual(["probe.1"]);
    expect(found({ manifest: { pages: [{ nodes: [layer({})] }] }, ...releases({ nodes: [layer({})] }) })).toEqual([]);
    expect(found(null)).toEqual([]);
  });

  it("leave the names of V4.0 undetected in release snapshots, so old files keep their bytes", () => {
    const node = layer({
      text: { characters: "a", font_size: 16, font_id: "inter-bold-4.0", align: "center" },
      grid_span: { columns: 2 },
      placement: { x: { kind: "start", offset: 0 }, y: { kind: "start", offset: 0 } },
    });
    expect(computeRequiredFeatures(releases({ nodes: [node] }))).toEqual(["document.format.1"]);
  });

  it("are supported names, not planned ones", () => {
    const planned = PLANNED_FORMAT_FEATURES.map((feature) => feature.name);
    for (const { name } of ADDED_FEATURES) {
      expect(SUPPORTED_FORMAT_FEATURES as readonly string[]).toContain(name);
      expect(planned).not.toContain(name);
    }
  });
});

// V5-F05 (0.3.2): the Rust test `names_of_modes_styles_and_chosen_variants` holds the same cases.
describe("modes, saved styles and variants chosen by a variable", () => {
  const needs = (document: unknown) => addedFeaturesOf(document).filter((name) => ["tokens.modes.2", "tokens.bindings.4", "styles.saved.1"].includes(name));
  const page = (extra: Record<string, unknown>, node: Record<string, unknown> = {}) => ({ manifest: { pages: [{ nodes: [layer(node)], ...extra }] } });

  it("names each where it is used, and nothing where it is empty", () => {
    expect(needs({ token_collections: [{ id: "c", name: "C", modes: [{ id: "m", name: "M" }] }] })).toEqual(["tokens.modes.2"]);
    expect(needs({ tokens: [{ mode_values: { m: { value: 1 } } }] })).toEqual(["tokens.modes.2"]);
    expect(needs(page({ modes: { c: "m" } }))).toEqual(["tokens.modes.2"]);
    expect(needs(page({}, { modes: { c: "m" } }))).toEqual(["tokens.modes.2"]);
    expect(needs(releases({ nodes: [layer({ modes: { c: "m" } })] }))).toEqual(["tokens.modes.2"]);
    expect(needs(page({}, { variant_tokens: { size: "t" } }))).toEqual(["tokens.bindings.4"]);
    expect(needs({ styles: [{ id: "s" }] })).toEqual(["styles.saved.1"]);
    expect(needs(page({}, { style: "s" }))).toEqual(["styles.saved.1"]);
    expect(needs(releases({ nodes: [layer({ effect_style: "s" })] }))).toEqual(["styles.saved.1"]);
    expect(needs({ ...page({ modes: {} }, { modes: {}, variant_tokens: {}, style: null }), styles: [], tokens: [{ mode_values: {} }], token_collections: [{ id: "c", name: "C" }] })).toEqual([]);
  });
});

describe("own look on an instance (components.overrides.2)", () => {
  const needs = (document: unknown) => addedFeaturesOf(document).filter((name) => name === "components.overrides.2");
  const page = (node: Record<string, unknown>) => ({ manifest: { pages: [{ nodes: [layer(node)] }] } });

  it("names a new look key on a layer and a lock on a component, nothing for old keys", () => {
    expect(needs(page({ overrides: { "box.surface.fills": [] } }))).toEqual(["components.overrides.2"]);
    expect(needs(page({ overrides: { "inner/box.surface.blur": null } }))).toEqual(["components.overrides.2"]);
    expect(needs(page({ overrides: { "pic.asset_ref": "p" } }))).toEqual(["components.overrides.2"]);
    expect(needs(page({ overrides: { "label.style": "s" } }))).toEqual(["components.overrides.2"]);
    expect(needs({ components: [{ locked_overrides: ["box.paint"], nodes: [] }] })).toEqual(["components.overrides.2"]);
    expect(needs(page({ overrides: { "box.paint": "none" } }))).toEqual([]);
    expect(needs({ components: [{ locked_overrides: [], nodes: [] }] })).toEqual([]);
    expect(needs(page({ overrides: {} }))).toEqual([]);
  });
});

describe("heads away from a layer's own strokes", () => {
  const needs = (document: unknown) => addedFeaturesOf(document).filter((name) => name === "shapes.1");
  const strokes = [{ id: "k", end_head: "arrow" }];
  const onPage = (node: object) => ({ manifest: { pages: [{ nodes: [node] }] } });

  it("needs shapes.1 for a saved style that holds them", () => {
    expect(needs({ styles: [{ id: "s", strokes }] })).toEqual(["shapes.1"]);
    expect(needs({ styles: [{ id: "s", strokes: [{ id: "k" }] }] })).toEqual([]);
  });

  it("needs shapes.1 for strokes an instance changes", () => {
    expect(needs(onPage({ overrides: { "layer.surface.strokes": strokes } }))).toEqual(["shapes.1"]);
    expect(needs(onPage({ overrides: { "layer.surface.strokes": [{ id: "k" }] } }))).toEqual([]);
  });
});
