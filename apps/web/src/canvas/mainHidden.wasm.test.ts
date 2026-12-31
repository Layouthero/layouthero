/**
 * @vitest-environment node
 *
 * A hidden main layer hides the copy: whatever hides it (the component, a value of the copy, a variant, a variable of
 * visibility, a width range), the design looks as when the layer of the copy itself is hidden.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, type Component, type Document, type Node, type Operation } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";

const red = { kind: "solid", r: 220, g: 40, b: 40, a: 255 } as const;
const blue = { kind: "solid", r: 40, g: 80, b: 200, a: 255 } as const;
const none = { top: 0, right: 0, bottom: 0, left: 0 };
const NARROW = { range_ids: [parseId("narrow")], set: { visible: false } };

interface Case {
  /** What is said of the main layer of the card. */
  root?: Partial<Record<string, unknown>>;
  component?: Partial<Record<string, unknown>>;
  /** What the copy says. */
  overrides?: Record<string, unknown>;
  variant?: Record<string, string>;
  /** The width the look is taken at. */
  width?: number;
  /** The copy stands inside another component, of which a copy stands on the page. */
  nested?: boolean;
  /** The copy stands in the slot of another copy. */
  slot?: boolean;
}

/** A row with a card copy (a frame with a rectangle in it) and a rectangle after it. */
function design(input: Case, copyHidden: boolean): Document {
  const store = F.storeOf(F.emptyDocument());
  const send = (operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  const create = (node: Node): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
  send([
    { kind: "DefineBreakpoint", breakpoint: { id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 500 } },
    { kind: "CreateToken", token: { id: parseId("t-off"), name: "off", kind: { kind: "boolean" }, value: false, alias: null } as never },
  ]);
  const root = F.leaf("tpl", "frame", null, [0, 0, 100, 80], { paint: red, ...input.root });
  root.children = [parseId("tpl-in")];
  const card = { id: parseId("card"), name: "Card", root_node_id: parseId("tpl"), nodes: [root, F.leaf("tpl-in", "rect", "tpl", [10, 10, 40, 30], { paint: blue })], overrides_whitelist: ["paint", "visible"], ...input.component } as unknown as Component;
  send([{ kind: "CreateComponent", component: card }]);
  send([create(F.leaf("row", "frame", null, [0, 0, 400, 200], { layout: { kind: "row", gap: 10, padding: none, align: "start" } }))]);
  const copy = (parent: string): Operation => ({ kind: "CreateInstance", id: parseId("copy"), component_id: parseId("card"), parent_id: parseId(parent) });
  if (input.nested) {
    const outer = F.leaf("o", "frame", null, [0, 0, 200, 120]);
    outer.children = [parseId("o-in")];
    const inner = F.leaf("o-in", "instance", "o", [5, 5, 100, 80], { component_ref: parseId("card"), overrides: input.overrides ?? {}, ...(input.variant ? { variant: input.variant } : {}), ...(copyHidden ? { visible: false } : {}) });
    send([{ kind: "CreateComponent", component: { id: parseId("outer"), name: "Outer", root_node_id: parseId("o"), nodes: [outer, inner], overrides_whitelist: ["paint"] } as unknown as Component }]);
    send([{ kind: "CreateInstance", id: parseId("holder"), component_id: parseId("outer"), parent_id: parseId("row") }]);
  } else if (input.slot) {
    const shell = F.leaf("s", "frame", null, [0, 0, 200, 120]);
    shell.children = [parseId("s-body")];
    send([{ kind: "CreateComponent", component: { id: parseId("shell"), name: "Shell", root_node_id: parseId("s"), nodes: [shell, F.leaf("s-body", "frame", "s", [5, 5, 180, 100])], overrides_whitelist: ["paint"], slots: [{ id: "body", name: "Body", node_id: parseId("s-body"), allowed_kinds: ["instance"] }] } as unknown as Component }]);
    send([{ kind: "CreateInstance", id: parseId("holder"), component_id: parseId("shell"), parent_id: parseId("row") }]);
    send([copy("holder")]);
  } else send([copy("row")]);
  if (!input.nested) {
    for (const [key, value] of Object.entries(input.overrides ?? {})) send([{ kind: "SetOverride", instance_id: parseId("copy"), key, value }]);
    if (input.variant) send([{ kind: "SetInstanceVariant", instance_id: parseId("copy"), variant: input.variant }]);
    if (copyHidden) send([{ kind: "UpdateNode", id: parseId("copy"), patch: { visible: false } }]);
  }
  send([create(F.leaf("after", "rect", "row", [0, 0, 30, 30], { paint: blue }))]);
  return store.getDocument() as Document;
}

const CASES: Array<[string, Case]> = [
  ["in the component", { root: { visible: false } }],
  ["by a value of the copy", { overrides: { visible: false } }],
  ["by a variant", { component: { variant_axes: [{ name: "state", values: ["on", "off"] }], variants: [{ combination: { state: "on" }, properties: {} }, { combination: { state: "off" }, properties: { visible: false } }] }, variant: { state: "off" } }],
  ["by a variable of visibility", { root: { token_bindings: { visible: parseId("t-off") } } }],
  ["at a width range", { root: { width_overrides: [NARROW] }, width: 400 }],
  ["in the component, the copy inside a component", { root: { visible: false }, nested: true }],
  ["by a value of the copy, the copy inside a component", { overrides: { visible: false }, nested: true }],
  ["in the component, the copy in a slot", { root: { visible: false }, slot: true }],
  ["in a component that keeps its space", { root: { visible: false, keeps_space: true } }],
];

describe.skipIf(!F.hasWasm)("a hidden main layer hides the copy", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  const seen = (document: Document, width: number) => {
    // A page one frame wide, so that its width range is the one asked for.
    const page = document.manifest.pages[0]!;
    const sized = { ...document, manifest: { ...document.manifest, pages: [{ ...page, nodes: page.nodes.map((node) => (node.id.value === "row" ? { ...node, geometry: { ...node.geometry, width } } : node)) }] } } as Document;
    const scene = renderer.projectFrame!(sized, 700, 300, { profile: "shapes" });
    return {
      pixels: Buffer.from(scene.rgba.slice().buffer).toString("base64"),
      after: scene.nodes.filter((node) => node.id === "after").map((node) => [node.x, node.y]),
      hit: scene.nodes.filter((node) => node.id === "copy" && node.painted).length,
    };
  };

  it.each(CASES)("%s", (_name, input) => {
    const width = input.width ?? 600;
    const got = seen(design(input, false), width);
    // As hidden itself; a main layer that keeps its space leaves the room, which the copy's layer alone can not say.
    const keeps = input.root?.keeps_space === true;
    const wanted = seen(design(keeps ? input : { ...input, root: { ...input.root } }, true), width);
    expect(got.hit).toBe(0);
    expect(got.pixels).toBe(wanted.pixels);
    expect(got.after).toEqual(wanted.after);
  });

  it.each([["on the page", {}], ["inside a component", { nested: true }], ["in a slot", { slot: true }]] as Array<[string, Case]>)("shows the copy %s when nothing hides it", (_name, input) => {
    expect(seen(design(input, false), 600).pixels).not.toBe(seen(design(input, true), 600).pixels);
  });

  it("a main layer that keeps its space leaves the room free", () => {
    const got = seen(design({ root: { visible: false, keeps_space: true } }, false), 600);
    const without = seen(design({ root: { visible: false } }, false), 600);
    expect(got.after[0]![0]).toBe(110);
    expect(without.after[0]![0]).toBe(0);
  });
});
