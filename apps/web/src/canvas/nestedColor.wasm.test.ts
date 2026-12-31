/**
 * @vitest-environment node
 *
 * A color of a copy is seen, also on a copy that stands inside a component and over plain fills of the main layer: the
 * canvas, the HTML export and detaching show the same color.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, type Component, type Document, type Operation } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import type { RustRenderer } from "@layouthero/renderer";
import { detachBatch } from "./detachMenu.tsx";
import * as F from "./lookTruth.fixture.ts";

const RED = { kind: "solid", r: 220, g: 40, b: 40, a: 255 } as const;
const BLUE = { kind: "solid", r: 10, g: 20, b: 230, a: 255 } as const;
const GREEN = { kind: "solid", r: 20, g: 200, b: 30, a: 255 } as const;
const fills = { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 220, g: 40, b: 40, a: 255 } } }] };

interface Case {
  /** The main layer of the card draws a plain fill and no paint of its own. */
  filled?: boolean;
  /** What the outer copy says. */
  outer?: Record<string, unknown>;
  /** What the inner copy holds inside the outer component. */
  inner?: Record<string, unknown>;
  /** What the card lets a copy change. */
  allow?: string[];
  /** No outer component: the copy of the card stands on the page. */
  plain?: boolean;
  variant?: boolean;
}

function build(input: Case): Document {
  const store = F.storeOf(F.emptyDocument());
  const send = (operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  send([{ kind: "CreateNode", node: F.leaf("page-frame", "frame", null, [0, 0, 300, 200]) as never } as Operation]);
  const main = F.leaf("c", "frame", null, [0, 0, 80, 60], input.filled ? { paint: { kind: "none" }, surface: fills } : { paint: RED });
  send([{ kind: "CreateComponent", component: { id: parseId("card"), name: "Card", root_node_id: main.id, nodes: [main], overrides_whitelist: input.allow ?? ["paint"] } as unknown as Component }]);
  if (input.plain) {
    send([{ kind: "CreateInstance", id: parseId("holder"), component_id: parseId("card"), parent_id: parseId("page-frame") }]);
  } else {
    const outer = F.leaf("o", "frame", null, [0, 0, 200, 120]);
    outer.children = [parseId("o-in")];
    const inner = F.leaf("o-in", "instance", "o", [5, 5, 80, 60], { component_ref: parseId("card"), paint: { kind: "none" }, overrides: input.inner ?? {} });
    const extra = input.variant ? { variant_axes: [{ name: "tone", values: ["plain", "blue"] }], variants: [{ combination: { tone: "plain" }, properties: {} }, { combination: { tone: "blue" }, properties: { "o-in.paint": BLUE } }] } : {};
    send([{ kind: "CreateComponent", component: { id: parseId("outer"), name: "Outer", root_node_id: parseId("o"), nodes: [outer, inner], overrides_whitelist: ["o-in.paint"], ...extra } as unknown as Component }]);
    send([{ kind: "CreateInstance", id: parseId("holder"), component_id: parseId("outer"), parent_id: parseId("page-frame") }]);
    if (input.variant) send([{ kind: "SetInstanceVariant", instance_id: parseId("holder"), variant: { tone: "blue" } }]);
  }
  for (const [key, value] of Object.entries(input.outer ?? {})) send([{ kind: "SetOverride", instance_id: parseId("holder"), key, value }]);
  return store.getDocument() as Document;
}

const CASES: Array<[string, Case, readonly number[]]> = [
  ["over a plain fill of the main layer", { filled: true, plain: true, outer: { paint: BLUE } }, [10, 20, 230]],
  ["a plain fill without a color of the copy", { filled: true, plain: true }, [220, 40, 40]],
  ["given to the copy inside by the outer copy", { outer: { "o-in.paint": BLUE } }, [10, 20, 230]],
  ["given from outside over a plain fill", { filled: true, outer: { "o-in.paint": BLUE } }, [10, 20, 230]],
  ["held by the copy inside, over a plain fill", { filled: true, inner: { paint: BLUE } }, [10, 20, 230]],
  ["given from outside over the one held inside", { inner: { paint: GREEN }, outer: { "o-in.paint": BLUE } }, [10, 20, 230]],
  ["given from outside over the longer spelling held inside", { inner: { "c.paint": GREEN }, outer: { "o-in.paint": BLUE } }, [10, 20, 230]],
  ["given by the path to the layer, over the one for the copy", { outer: { "o-in.paint": GREEN, "o-in/paint": BLUE } }, [10, 20, 230]],
  ["given by a variant of the outer component", { variant: true }, [10, 20, 230]],
  ["not let in by the component inside", { allow: [], outer: { "o-in.paint": BLUE } }, [220, 40, 40]],
];

describe.skipIf(!F.hasWasm)("a color of a copy is seen", () => {
  let renderer: RustRenderer;
  beforeAll(async () => { renderer = await F.openRenderer(); });
  afterAll(() => renderer?.dispose());

  const pixel = (document: Document): number[] => {
    const frame = renderer.projectFrame(document as never, 300, 200, { profile: "shapes" } as never) as unknown as { rgba: Uint8Array };
    const at = (30 * 300 + 30) * 4;
    return [...frame.rgba.slice(at, at + 3)];
  };
  const inHtml = (document: Document): boolean[] => {
    const html = exportHtml(document, { format: "html" } as never).files.map((file) => file.content).join("\n");
    return [[10, 20, 230], [220, 40, 40], [20, 200, 30]].map((color) => html.includes(`rgb(${color.join(",")})`));
  };

  it("leaves a color stored on the layer of the copy inside without effect, as before", () => {
    const stray = build({});
    const outer = stray.components.find((item) => item.id.value === "outer")!;
    (outer.nodes[1] as { paint: unknown }).paint = BLUE;
    expect(pixel(stray)).toEqual([220, 40, 40]);
  });

  it.each([["the copy inside", "o-in.paint"], ["the layer inside", "o-in/paint"]])("keeps the color on the canvas after it is pushed to the component, given to %s", (_, key) => {
    const document = build({ filled: true, outer: { [key]: BLUE } });
    const store = F.storeOf(document);
    const pushed = store.applyBatch({ expected_revision: document.manifest.revision, operations: [{ kind: "PushOverrides", instance_id: parseId("holder"), keys: [key] } as never] });
    expect(pushed.ok ? null : pushed.error.message).toBeNull();
    const after = store.getDocument() as Document;
    expect(after.manifest.pages[0]!.nodes.find((node) => node.id.value === "holder")!.overrides).toEqual({});
    expect(pixel(after)).toEqual([10, 20, 230]);
  });

  it.each(CASES)("%s", (_, input, color) => {
    const document = build(input);
    expect(pixel(document)).toEqual(color);
    expect(inHtml(document)).toEqual([[10, 20, 230], [220, 40, 40], [20, 200, 30]].map((item) => item.join() === color.join()));
    const store = F.storeOf(document);
    const detached = store.applyBatch({ expected_revision: document.manifest.revision, operations: (detachBatch(document, "pg", ["holder"], true) as { operations: Operation[] }).operations });
    expect(detached.ok ? null : detached.error.message).toBeNull();
    expect(pixel(store.getDocument() as Document)).toEqual(color);
  });
});
