import { describe, expect, it } from "vitest";
import { fromJson } from "@layouthero/core";
import cases from "../../../../packages/core/src/__fixtures__/width-variant-cases.json";
import { controlsOfFrame, shownDocument } from "./controls.ts";

// A control whose set follows the width: what Preview lists and draws is the variant of the width of the frame.
function controlDocument(width: number) {
  const raw = structuredClone(cases.drawn[0]!.document) as unknown as {
    manifest: { pages: { nodes: { id: string; geometry: { width: number } }[] }[]; required_features: string[] };
    components: { id: string }[];
    component_sets: unknown[];
  };
  raw.manifest.pages[0]!.nodes.find((node) => node.id === "frame")!.geometry.width = width;
  // The set gets a hover look: Default and Hover of each size.
  const hover = (id: string) => {
    const copy = JSON.parse(JSON.stringify(raw.components.find((item) => item.id === id)).replaceAll(`${id}-`, `${id}h-`)) as { id: string };
    copy.id = `${id}h`;
    return copy;
  };
  raw.components.push(hover("bd"), hover("bp"));
  raw.component_sets = [{
    id: "buttons", name: "Button", width_axis: "Size",
    axes: [{ name: "Size", values: ["Desktop", "Phone"] }, { name: "State", values: ["Default", "Hover"], states: { hover: "Hover" } }],
    members: [
      { component_id: "bd", values: ["Desktop", "Default"] },
      { component_id: "bp", values: ["Phone", "Default"] },
      { component_id: "bdh", values: ["Desktop", "Hover"] },
      { component_id: "bph", values: ["Phone", "Hover"] },
    ],
  }];
  raw.manifest.required_features = ["components.properties.2", "components.sets.1", "components.states.1", "components.width-variant.1", "layout.width-overrides.1"];
  return fromJson(JSON.stringify(raw));
}

const plain = (width: number) => controlsOfFrame(controlDocument(width), "frame").find((control) => control.instanceId === "plain")!;

describe("controls of a set that follows the width", () => {
  it("are those of the variant drawn at the width of the frame", () => {
    expect([plain(400).componentId, plain(400).values]).toEqual(["bp", ["Phone", "Default"]]);
    expect([plain(900).componentId, plain(900).values]).toEqual(["bd", ["Desktop", "Default"]]);
  });

  it("draw the look of that variant", () => {
    const looked = shownDocument(controlDocument(400), {}, { "plain/": "bph" });
    expect(looked.manifest.pages[0]!.nodes.find((node) => node.id.value === "plain")!.component_ref!.value).toBe("bph");
    const rest = shownDocument(controlDocument(400));
    expect(rest.manifest.pages[0]!.nodes.find((node) => node.id.value === "plain")!.component_ref!.value).toBe("bp");
  });
});
