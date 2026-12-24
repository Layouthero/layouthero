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
