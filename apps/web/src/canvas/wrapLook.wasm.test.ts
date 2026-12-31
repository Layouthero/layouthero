/**
 * @vitest-environment node
 *
 * Group, ungroup and "Frame selection" leave the design as it looked: the smallest document for every way in which
 * they did not, drawn by the real engine.
 */
import { describe, expect, it } from "vitest";
import { parseId, type Component, type Document, type Operation } from "@layouthero/core";
import * as F from "./lookTruth.fixture.ts";
import { createComponentFromNodeCommand } from "./componentCommand.ts";
import { groupSelectionCommand, ungroupSelectionCommand } from "./hierarchyCommand.ts";

const red = { kind: "solid" as const, r: 200, g: 0, b: 0, a: 255 };
const black = { r: 0, g: 0, b: 0, a: 255 };
const at = (x: number, y: number, rotation = 0) => ({ geometry: { x, y, width: 60, height: 40, rotation } });
const layout = (kind: "column" | "grid") => ({ layout: kind === "grid" ? { kind, columns: 3, gap: 4, row_gap: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } : { kind, gap: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } });
const pin = (x: object, y: object): Operation => ({ kind: "SetPlacement", id: parseId("a"), placement: { x, y } as never });
const item = (set: object): Operation => ({ kind: "SetLayoutItem", id: parseId("a"), set: set as never });

/** One board with a red layer "a" and, after it, a black layer "b". */
interface Case {
  name: string;
  layer?: object;
  board?: object;
  then?: Operation[];
  /** "a" is not drawn: its own box says nothing about the look. */
  unseen?: true;
}

const CASES: Case[] = [
  { name: "a turned layer", layer: at(40, 40, 15) },
  { name: "an outer shadow", layer: { surface: { shadows: [{ id: "s", visible: true, kind: "outer", blur: 8, spread: 0, offset_x: 10, offset_y: 10, color: black }] } } },
  { name: "an outside stroke", layer: { surface: { strokes: [{ id: "st", visible: true, thickness: 8, align: "outer", cap: "butt", join: "miter", dash: [], color: black }] } } },
  { name: "a layer blur", layer: { surface: { blur: { kind: "layer", radius: 12 } } } },
  { name: "a layer pinned to the far side", then: [pin({ kind: "end", offset: 20 }, { kind: "start", offset: 10 })] },
  { name: "a layer pinned to both sides", then: [pin({ kind: "stretch", start: 20, end: 30 }, { kind: "center", offset: 5 })] },
  { name: "a pinned layer in an auto layout", board: layout("column"), then: [pin({ kind: "end", offset: 20 }, { kind: "start", offset: 90 })] },
  { name: "a layer that fills an auto layout", board: layout("column"), layer: { size_mode: ["fill", "fixed"] } },
  { name: "a margin", board: layout("column"), then: [item({ margin: { top: 12, left: 12 } })] },
  { name: "an alignment of its own", board: layout("column"), then: [item({ align_self: "end" })] },
  { name: "two grid columns", board: layout("grid"), then: [{ kind: "SetGridSpan", id: parseId("a"), grid_span: { columns: 3 } }] },
  { name: "a layer hidden at a narrower width", board: layout("column"), then: [{ kind: "DefineBreakpoint", breakpoint: { id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 200 } }, { kind: "SetWidthOverride", id: parseId("a"), range_ids: [parseId("narrow")], set: { visible: false } }] },
  { name: "a grid cell", board: layout("grid"), then: [{ kind: "SetGridCell", id: parseId("a"), grid_cell: { column: 2, row: 2 } }] },
];

function made(entry: Case) {
  const store = F.storeOf(F.emptyDocument());
  const send = (operation: Operation) => {
    const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: [operation] });
    if (!result.ok) throw result.error;
  };
  send({ kind: "CreateNode", node: F.leaf("board", "frame", null, [0, 0, 300, 300], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, ...entry.board }), page_id: parseId("pg") });
  send({ kind: "CreateNode", node: F.leaf("a", "rect", "board", [40, 40, 60, 40], { paint: red, ...entry.layer }) });
  send({ kind: "CreateNode", node: F.leaf("b", "rect", "board", [200, 200, 50, 30], { paint: { kind: "solid", ...black } }) });
  for (const operation of entry.then ?? []) send(operation);
  return store;
}

const withWasm = F.hasWasm ? describe : describe.skip; // CI has the artifacts: fail there, never skip

withWasm("wrapping keeps the look", () => {
  for (const into of ["group", "frame"] as const) {
    it.each(CASES)(`${into}: $name`, async (entry) => {
      const renderer = await F.openRenderer();
      const seen = entry.unseen ? { only: (id: string) => id !== "a" } : {};
      try {
        const store = made(entry);
        const doc = () => store.getDocument() as Document;
        const before = F.look(renderer, doc());
        const wrap = groupSelectionCommand({ document: doc(), pageId: "pg", selection: ["a"], sceneNodes: F.boxesOf(renderer, doc()), into });
        expect(wrap.ok ? "" : wrap.message).toBe("");
        if (!wrap.ok) return;
        const sent = F.send(store, wrap.batch, F.boxesOf(renderer, doc()));
        expect(sent.ok ? "" : sent.error.message).toBe("");
        expect(F.differences(before, F.look(renderer, doc()), seen)).toEqual([]);
        if (into !== "group") return;
        const back = ungroupSelectionCommand({ document: doc(), pageId: "pg", selection: wrap.selection, sceneNodes: F.boxesOf(renderer, doc()) });
        expect(back.ok ? "" : back.message).toBe("");
        if (!back.ok) return;
        const undone = F.send(store, back.batch, F.boxesOf(renderer, doc()));
        expect(undone.ok ? "" : undone.error.message).toBe("");
        expect(F.differences(before, F.look(renderer, doc()), seen)).toEqual([]);
      } finally {
        renderer.dispose();
      }
    });
  }

  // What the canvas does not show is not wrapped, whether the base or the drawn width range hides it.
  it.each(["group", "frame"] as const)("%s: a layer hidden at this width is refused", async (into) => {
    const renderer = await F.openRenderer();
    try {
      const store = made({ name: "", board: layout("column"), then: [{ kind: "DefineBreakpoint", breakpoint: { id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 600 } }, { kind: "SetWidthOverride", id: parseId("a"), range_ids: [parseId("narrow")], set: { visible: false } }] });
      const doc = store.getDocument() as Document;
      const wrap = groupSelectionCommand({ document: doc, pageId: "pg", selection: ["a"], sceneNodes: F.boxesOf(renderer, doc), into });
      expect(wrap.ok).toBe(false);
    } finally {
      renderer.dispose();
    }
  });

  it.each(["group", "frame"] as const)("%s: a layer in a slot of an instance stays in its place", async (into) => {
    const renderer = await F.openRenderer();
    try {
      const store = F.storeOf(F.emptyDocument());
      const doc = () => store.getDocument() as Document;
      const send = (operation: Operation) => {
        const result = store.applyBatch({ expected_revision: doc().manifest.revision, operations: [operation] });
        if (!result.ok) throw result.error;
      };
      send({ kind: "CreateComponent", component: { id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: [], slots: [{ id: "body", name: "Body", node_id: parseId("slot"), allowed_kinds: ["rect", "group", "frame"] }], nodes: [F.leaf("root", "frame", null, [0, 0, 200, 150], { paint: { kind: "none" }, children: [parseId("slot")] }), F.leaf("slot", "frame", "root", [30, 20, 150, 100], { paint: red })] } });
      send({ kind: "CreateInstance", id: parseId("i"), component_id: parseId("card"), page_id: parseId("pg"), geometry: { x: 0, y: 0, width: 200, height: 150, rotation: 0 } });
      send({ kind: "CreateNode", node: F.leaf("a", "rect", "i", [10, 15, 40, 20], { slot: "body", paint: { kind: "solid", ...black } }) });
      const before = F.look(renderer, doc());
      const wrap = groupSelectionCommand({ document: doc(), pageId: "pg", selection: ["a"], sceneNodes: F.boxesOf(renderer, doc()), into });
      expect(wrap.ok ? "" : wrap.message).toBe("");
      if (!wrap.ok) return;
      const sent = F.send(store, wrap.batch, F.boxesOf(renderer, doc()));
      expect(sent.ok ? "" : sent.error.message).toBe("");
      expect(F.differences(before, F.look(renderer, doc()))).toEqual([]);
      if (into !== "group") return;
      const back = ungroupSelectionCommand({ document: doc(), pageId: "pg", selection: wrap.selection, sceneNodes: F.boxesOf(renderer, doc()) });
      expect(back.ok ? "" : back.message).toBe("");
      if (!back.ok) return;
      expect(F.send(store, back.batch, F.boxesOf(renderer, doc())).ok).toBe(true);
      expect(F.differences(before, F.look(renderer, doc()))).toEqual([]);
    } finally {
      renderer.dispose();
    }
  });
});

/** A board with a copy whose slot frame stands away from the copy's corner, and layers "p" and "q" in that slot. */
function inSlot(layoutKind: "none" | "column", pins: string[]) {
  const store = F.storeOf(F.emptyDocument());
  const doc = () => store.getDocument() as Document;
  const send = (...operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: doc().manifest.revision, operations });
    if (!result.ok) throw result.error;
  };
  const inner = layoutKind === "column" ? { kind: "column" as const, gap: 4, padding: { top: 6, right: 6, bottom: 6, left: 6 }, align: "start" as const } : { kind: "none" as const };
  send({ kind: "CreateNode", node: F.leaf("source", "frame", null, [0, 400, 260, 200], {}), page_id: parseId("pg") });
  send({ kind: "CreateNode", node: F.leaf("room", "frame", "source", [50, 60, 180, 110], { layout: inner }) });
  const component = createComponentFromNodeCommand({ document: doc(), pageId: "pg", sourceNodeId: "source", name: "Card" });
  if (!component.ok) throw new Error(component.message);
  send(...component.batch.operations);
  const master = (doc().components[0] as Component).nodes.find((node) => node.name === "room")!;
  send({ kind: "UpdateComponent", id: parseId(component.componentId!), patch: { slots: [{ id: "body", name: "Body", node_id: master.id, allowed_kinds: ["rect", "group", "frame"] }] } } as Operation);
  send({ kind: "CreateInstance", id: parseId("copy"), component_id: parseId(component.componentId!), page_id: parseId("pg"), geometry: { x: 20, y: 30, width: 260, height: 200, rotation: 0 } });
  send({ kind: "CreateNode", node: F.leaf("p", "rect", "copy", [8, 10, 40, 30], { slot: "body", paint: red }) });
  send({ kind: "CreateNode", node: F.leaf("q", "rect", "copy", [70, 50, 30, 20], { slot: "body", paint: { kind: "solid", ...black } }) });
  const side = (kind: "start" | "end", offset: number) => ({ kind, offset });
  for (const id of pins) {
    const placement = id === "p" ? { x: side("end", 12), y: side("start", 14) } : { x: side("start", 90), y: side("end", 8) };
    send({ kind: "SetPlacement", id: parseId(id), placement } as Operation);
  }
  return store;
}

withWasm("wrapping in a slot keeps the look", () => {
  const cases: Array<[string, "none" | "column", string[], string[]]> = [];
  for (const layout of ["none", "column"] as const) {
    cases.push([`${layout}: one pinned layer`, layout, ["p"], ["p"]]);
    cases.push([`${layout}: two pinned layers`, layout, ["p", "q"], ["p", "q"]]);
    cases.push([`${layout}: an unpinned layer`, layout, [], ["p"]]);
  }
  cases.push(["none: a pinned and an unpinned layer", "none", ["p"], ["p", "q"]]);
  cases.push(["none: an unpinned layer above a pinned one", "none", ["q"], ["p", "q"]]);
  for (const into of ["group", "frame"] as const) {
    it.each(cases)(`${into}, %s`, async (_name, layout, pins, selection) => {
      const renderer = await F.openRenderer();
      try {
        const store = inSlot(layout, pins);
        const doc = () => store.getDocument() as Document;
        const before = F.look(renderer, doc());
        const step = (made: ReturnType<typeof groupSelectionCommand>) => {
          if (!made.ok) throw new Error(made.message);
          const sent = F.send(store, made.batch, F.boxesOf(renderer, doc()));
          expect(sent.ok ? "" : sent.error.message).toBe("");
          expect(F.differences(before, F.look(renderer, doc()), {})).toEqual([]);
        };
        step(groupSelectionCommand({ document: doc(), pageId: "pg", selection, sceneNodes: F.boxesOf(renderer, doc()), into, makeId: () => "made" }));
        if (into === "group") step(ungroupSelectionCommand({ document: doc(), pageId: "pg", selection: ["made"], sceneNodes: F.boxesOf(renderer, doc()) }));
      } finally {
        renderer.dispose();
      }
    });
  }
});
