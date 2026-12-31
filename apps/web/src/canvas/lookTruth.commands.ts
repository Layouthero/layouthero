// The commands of a person that promise that the design looks as before, each with every place of a document
// it can be used on. The commands are the ones the interface calls.
import {
  parseId,
  setLayoutItemBatch,
  STYLE_FIELD,
  STYLE_KINDS,
  type Component,
  type Document,
  type DocumentStore,
  type Node,
  type Operation,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { detachBatch, detachTargets } from "./detachMenu.tsx";
import { deleteComponentCommand } from "./deleteComponent.ts";
import { createComponentFromNodeCommand, resetInstanceOverrideCommand, setInstanceOverrideCommand, updateComponentCommand } from "./componentCommand.ts";
import { createSeveralComponentsCommand } from "./createSeveralComponents.ts";
import { combineOperations, proposeCombine, renameValue } from "./variantSetEdits.ts";
import { groupSelectionCommand, reparentCommand, ungroupSelectionCommand } from "./hierarchyCommand.ts";
import { duplicateSelectionCommand } from "./duplicate.ts";
import { duplicatePageCommand, planMoveToPage } from "./pageActions.ts";
import { styleFrom } from "./styleEdits.ts";
import { linkColorCommand, unlinkedColors } from "./unlinkedColors.ts";
import { setLayoutCommand, updateNodeCommand } from "./nodeCommand.ts";
import { percentGives, percentRoom, percentThatKeeps } from "./percentByHand.ts";
import { projectWith, withRangeSizes } from "./rangeKeep.ts";
import { shownGeometry } from "./shownGeometry.ts";
import { createPageCommand, renamePageCommand } from "./pageCommand.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export interface Trial {
  renderer: RustRenderer;
  /** A fresh store with the document of the seed. */
  store: DocumentStore;
  scene: SceneBox[];
  before: F.View[];
}

export interface Outcome {
  /** What the command was used on. */
  on: string;
  /** Where the look is not as before; empty when the promise holds. */
  found: string[];
}

export interface Command {
  name: string;
  /** The places of this document the command is offered on. */
  places(document: Document): string[];
  /** Null when the editor refuses it there. */
  run(trial: Trial, place: string): Outcome | null;
}

const doc = (store: DocumentStore) => store.getDocument() as Document;
const nodesOf = (document: Document) => F.pageOf(document).nodes;
const nodeOf = (document: Document, id: string) => nodesOf(document).find((node) => node.id.value === id);
const componentOf = (document: Document, node: Node | undefined) => document.components.find((item) => item.id.value === node?.component_ref?.value) as Component | undefined;
const sourceIds = (document: Document) => new Set(document.components.flatMap((component) => component.nodes.map((node) => node.id.value)));
/** Page layers a component's template is kept in step with: the template's id ends in theirs. */
const followed = (document: Document) => new Set([...sourceIds(document)].map((id) => id.replace(/^tpl-[0-9a-f]+-/, "")));
const instances = (document: Document) => nodesOf(document).filter((node) => node.kind === "instance").map((node) => node.id.value);

function subtree(document: Document, id: string): Set<string> {
  const found = new Set<string>([id]);
  for (const child of nodeOf(document, id)?.children ?? []) for (const item of subtree(document, child.value)) found.add(item);
  return found;
}

/** The page with only `id`, what is in it and what holds it drawn. */
function isolate(document: Document, id: string): Document {
  const keep = subtree(document, id);
  for (let at = nodeOf(document, id)?.parent_id?.value; at; at = nodeOf(document, at)?.parent_id?.value) keep.add(at);
  const pages = document.manifest.pages.map((page) => page.id.value !== "pg" ? page : { ...page, nodes: page.nodes.map((node) => keep.has(node.id.value) ? node : { ...node, visible: false }) });
  return { ...document, manifest: { ...document.manifest, pages } } as Document;
}

/** Sends the batch and says where the whole page then looks different. */
function held(trial: Trial, on: string, batch: CanvasBatch | { operations: Operation[] }, options: Parameters<typeof F.differences>[2] = {}, scene = true): Outcome | null {
  const document = doc(trial.store);
  // The step of the editor that keeps sizes at the widths that are not shown.
  const result = trial.store.applyBatch(withRangeSizes(document, F.editorBatch(document, { expected_revision: document.manifest.revision, operations: batch.operations }, scene ? trial.scene : null), projectWith(trial.renderer), trial.scene));
  if (!result.ok) return null;
  return { on, found: F.differences(trial.before, F.look(trial.renderer, doc(trial.store)), options) };
}

const detach = (deep: boolean): Command => ({
  name: deep ? "detach everything inside" : "detach an instance",
  places: (document) => instances(document),
  run: (trial, id) => detachTargets(doc(trial.store), "pg", [id]).length === 0 ? null : held(trial, id, detachBatch(doc(trial.store), "pg", [id], deep)),
});

const group = (into: "group" | "frame", several: boolean): Command => ({
  name: `${into === "frame" ? "wrap in a frame" : "group"}${several ? " two layers" : ""}, then ungroup`,
  places: (document) => several
    // Two layers of a layout or of a slot become one item of it: there the layout decides where they stand, as the
    // command says. So the promise is for two layers that stand where they were put.
    ? nodesOf(document).flatMap((node) => node.children.length >= 2 && node.layout.kind === "none" && node.kind !== "instance" ? [`${node.children[0]!.value} ${node.children[1]!.value}`] : [])
    // A layer hidden at this width shows nothing; only the place it keeps for later is reported for it.
    : nodesOf(document).filter((node) => !node.width_overrides?.some((over) => over.set.visible === false)).map((node) => node.id.value),
  run(trial, place) {
    const selection = place.split(" ");
    const made = groupSelectionCommand({ document: doc(trial.store), pageId: "pg", selection, sceneNodes: trial.scene, into });
    if (!made.ok) return null;
    const parent = nodeOf(doc(trial.store), nodeOf(doc(trial.store), selection[0]!)!.parent_id?.value ?? "");
    const what = selection.map((id) => { const n = nodeOf(doc(trial.store), id)!; return `${n.kind}/${n.size_mode.join()}${n.size_rel ? "/rel" : ""}${n.margin ? "/margin" : ""}${n.placement ? "/pin" : ""}${n.width_overrides ? "/width" : ""}${n.grid_span ? "/span" : ""}`; }).join(" ");
    // Inside the new node no layout fills or gives a percent: the side keeps the length drawn now, which is right for this
    // width and mode only. Nor do layers with pins of their own go apart in one box as they did in the frame.
    const here = selection.some((id) => { const n = nodeOf(doc(trial.store), id)!; return n.size_mode.includes("fill") || n.size_rel || (several && n.placement); });
    const options = here ? { views: (name: string) => name === "as is at 1000" } : {};
    const first = held(trial, `${place} (${into}) in ${parent?.layout.kind ?? "page"} of ${what}`, made.batch, options);
    if (!first || first.found.length > 0) return first;
    const back = ungroupSelectionCommand({ document: doc(trial.store), pageId: "pg", selection: made.selection, sceneNodes: F.boxesOf(trial.renderer, doc(trial.store)) });
    if (!back.ok) return first;
    const second = held(trial, `${place} (ungroup)`, back.batch, options);
    return second ?? first;
  },
});

export const COMMANDS: Command[] = [
  detach(false),
  detach(true),
  {
    name: "delete a component and detach its copies",
    places: (document) => document.components.map((component) => component.id.value),
    run(trial, id) {
      const made = deleteComponentCommand({ document: doc(trial.store), componentId: id, action: "detach-and-delete" });
      return made.ok ? held(trial, id, made.batch) : null;
    },
  },
  {
    name: "make a component of a layer",
    places: (document) => nodesOf(document).filter((node) => node.kind !== "instance").map((node) => node.id.value),
    run(trial, id) {
      const made = createComponentFromNodeCommand({ document: doc(trial.store), pageId: "pg", sourceNodeId: id, name: "Made" });
      return made.ok ? held(trial, id, made.batch) : null;
    },
  },
  {
    name: "make several components",
    places: () => ["all"],
    run(trial) {
      const ids = F.pageOf(doc(trial.store)).ordered_root_ids.flatMap((root) => nodeOf(doc(trial.store), root.value)?.children.map((child) => child.value) ?? []).filter((id) => nodeOf(doc(trial.store), id)?.kind !== "instance").slice(0, 6);
      const made = createSeveralComponentsCommand({ document: doc(trial.store), pageId: "pg", nodeIds: ids });
      return made.ok ? held(trial, ids.join(" "), made.batch) : null;
    },
  },
  {
    name: "combine components into a set",
    places: (document) => {
      const taken = new Set((document.component_sets ?? []).flatMap((set) => set.members.map((member) => member.component_id.value)));
      const open = document.components.filter((component) => !taken.has(component.id.value)).map((component) => component.id.value);
      return open.flatMap((a, at) => open.slice(at + 1).map((b) => `${a} ${b}`));
    },
    run(trial, place) {
      const pair = place.split(" ").map((id) => doc(trial.store).components.find((component) => component.id.value === id) as Component);
      const combined = combineOperations(doc(trial.store), proposeCombine(pair, (position) => `axis${position}`), false);
      return held(trial, place, { operations: combined.operations });
    },
  },
  group("group", false),
  group("group", true),
  group("frame", false),
  group("frame", true),
  {
    name: "duplicate a layer where it is, then delete the original",
    // Not a layer of a component's source: deleting one that copies still change makes the component wait for the
    // person instead of losing their changes, so the copies show both for a while.
    places: (document) => {
      const sources = followed(document);
      return nodesOf(document).filter((node) => ![...subtree(document, node.id.value)].some((id) => sources.has(id))).map((node) => node.id.value);
    },
    run(trial, id) {
      const made = duplicateSelectionCommand({ document: doc(trial.store), pageId: "pg", selection: [id], memory: null, offset: { x: 0, y: 0 } });
      if (!made.ok || !F.send(trial.store, made.batch, trial.scene).ok) return null;
      return held(trial, id, { operations: [{ kind: "DeleteNode", id: parseId(id) }] }, { anyIds: true });
    },
  },
  {
    name: "duplicate the page",
    places: () => ["pg"],
    run(trial) {
      const made = duplicatePageCommand({ document: doc(trial.store), pageId: "pg" });
      if (!made.ok || !F.send(trial.store, made.batch).ok) return null;
      return { on: "pg", found: F.differences(trial.before, F.look(trial.renderer, doc(trial.store), made.pageId), { anyIds: true }) };
    },
  },
  {
    name: "move a layer out of its frame to the page",
    places: (document) => nodesOf(document).filter((node) => {
      const parent = node.parent_id ? nodeOf(document, node.parent_id.value) : undefined;
      // A layer of the page takes neither the modes, the opacity nor the cut edges of a frame it left, and it is
      // drawn after the frame: those are the design's own reasons to look different.
      // On the page a layer counts as a screen of its own: one that is narrower than its screen was shows what it and
      // the layers in it say for that width.
      const inside = subtree(document, node.id.value);
      const ranged = nodesOf(document).some((item) => inside.has(item.id.value) && item.width_overrides);
      return parent !== undefined && !parent.parent_id && parent.layout.kind === "none" && !parent.modes && parent.opacity == null && !ranged;
    }).map((node) => node.id.value),
    run(trial, id) {
      const frame = nodeOf(doc(trial.store), id)!.parent_id!;
      if (!F.send(trial.store, { operations: [{ kind: "UpdateNode", id: frame, patch: { clip_content: false } }] }).ok) return null;
      const uncut = { ...trial, before: F.look(trial.renderer, doc(trial.store)) };
      const made = reparentCommand({ document: doc(trial.store), pageId: "pg", ids: [id], parentId: null, index: F.pageOf(doc(trial.store)).ordered_root_ids.length, sceneNodes: trial.scene });
      if (!made.ok) return null;
      // A side or a place that the frame gave is, from now on, the one of the width it was taken from.
      const node = nodeOf(doc(trial.store), id)!;
      const given = node.size_mode.includes("fill") || node.size_rel || node.placement;
      return held(uncut, id, made.batch, { pixels: false, ...(given ? { views: (name: string) => !name.endsWith("420") } : {}) });
    },
  },
  {
    name: "move a frame with everything in it to another page",
    places: (document) => F.pageOf(document).ordered_root_ids.map((id) => id.value),
    run(trial, id) {
      const page = createPageCommand({ document: doc(trial.store), name: "Other" });
      if (!page.ok || !F.send(trial.store, page.batch).ok) return null;
      const target = doc(trial.store).manifest.pages.at(-1)!.id.value;
      const inside = subtree(doc(trial.store), id);
      const alone = doc(trial.store);
      const only = { ...alone, manifest: { ...alone.manifest, pages: alone.manifest.pages.map((item) => item.id.value !== "pg" ? item : { ...item, nodes: item.nodes.filter((node) => inside.has(node.id.value)), ordered_root_ids: [parseId(id)] }) } } as Document;
      const before = F.look(trial.renderer, only);
      const plan = planMoveToPage({ document: doc(trial.store), pageId: "pg", ids: [id], targetPageId: target, sceneNodes: trial.scene });
      if (!plan.ok) return null;
      const batch = (plan as unknown as { batch: CanvasBatch }).batch;
      if (!F.send(trial.store, batch, trial.scene).ok) return null;
      return { on: id, found: F.differences(before, F.look(trial.renderer, doc(trial.store), target)) };
    },
  },
  {
    name: "save a style from a layer and use it",
    places: (document) => nodesOf(document).flatMap((node) => STYLE_KINDS.filter((kind) => !node[STYLE_FIELD[kind]] && styleFrom(node, kind, "-") !== null).map((kind) => `${node.id.value} ${kind}`)),
    run(trial, place) {
      const [id, kind] = place.split(" ") as [string, (typeof STYLE_KINDS)[number]];
      const style = styleFrom(nodeOf(doc(trial.store), id)!, kind, "Made", { includeCorners: true });
      if (!style) return null;
      // A style paints the same color over the box in another order of blending: a few edge pixels of a turned or round
      // layer may differ by a shade.
      return held(trial, place, { operations: [{ kind: "CreateStyle", style }, { kind: "UpdateNode", id: parseId(id), patch: { [STYLE_FIELD[kind]]: style.id.value } }] }, { edges: 40 });
    },
  },
  {
    name: "make a variable from a color and link its layers",
    places: (document) => unlinkedColors(document).map((entry) => entry.hex),
    run(trial, hex) {
      const entry = unlinkedColors(doc(trial.store)).find((item) => item.hex === hex)!;
      const made = linkColorCommand(doc(trial.store), entry);
      return made ? held(trial, hex, made.batch) : null;
    },
  },
  {
    name: "reset an instance that changed nothing",
    places: (document) => instances(document).filter((id) => Object.keys(nodeOf(document, id)!.overrides).length === 0),
    run(trial, id) {
      const made = resetInstanceOverrideCommand({ document: doc(trial.store), instanceId: id });
      return made.ok ? held(trial, id, made.batch) : null;
    },
  },
  {
    name: "type the value a text already has, then reset it",
    places: (document) => instances(document).flatMap((id) => (componentOf(document, nodeOf(document, id))?.overrides_whitelist ?? []).filter((key) => key.endsWith("characters") && !(key in nodeOf(document, id)!.overrides)).map((key) => `${id} ${key}`)),
    run(trial, place) {
      const [id, key] = place.split(" ") as [string, string];
      const component = componentOf(doc(trial.store), nodeOf(doc(trial.store), id))!;
      const value = component.nodes.find((node) => node.id.value === key.split(".")[0])?.text?.characters;
      if (value === undefined) return null;
      const set = setInstanceOverrideCommand({ document: doc(trial.store), pageId: "pg", instanceId: id, key, value });
      if (!set.ok) return null;
      const first = held(trial, place, set.batch);
      if (!first || first.found.length > 0) return first;
      const reset = resetInstanceOverrideCommand({ document: doc(trial.store), instanceId: id, key });
      return reset.ok ? held(trial, `${place} reset`, reset.batch) ?? first : first;
    },
  },
  {
    name: "push the changes of an instance to its component",
    // Pushing "hidden" hides the component's other copies too, which is what it means.
    places: (document) => instances(document).filter((id) => { const { overrides } = nodeOf(document, id)!; return Object.keys(overrides).length > 0 && overrides.visible === undefined; }),
    run(trial, id) {
      const before = F.look(trial.renderer, isolate(doc(trial.store), id));
      if (!F.send(trial.store, { operations: [{ kind: "PushOverrides", instance_id: parseId(id), confirm: true }] }, trial.scene).ok) return null;
      return { on: id, found: F.differences(before, F.look(trial.renderer, isolate(doc(trial.store), id))) };
    },
  },
  {
    name: "a percent side made fixed",
    places: (document) => nodesOf(document).flatMap((node) => (["width", "height"] as const).filter((side) => percentGives(node, side)).map((side) => `${node.id.value} ${side}`)),
    run(trial, place) {
      const [id, side] = place.split(" ") as [string, "width" | "height"];
      const node = nodeOf(doc(trial.store), id)!;
      const axis = side === "width" ? 0 : 1;
      const drawn = trial.scene.find((box) => box.id === id);
      if (!drawn) return null;
      // As `setSizeModeAxis` of the inspector does it.
      const mode: Node["size_mode"] = [...node.size_mode];
      mode[axis] = "fixed";
      const made = updateNodeCommand({ document: doc(trial.store), pageId: "pg", id, patch: { size_mode: mode, geometry: { ...node.geometry, [side]: drawn[side] } } });
      if (!made.ok) return null;
      const rest = { ...node.size_rel };
      delete rest[side];
      // A pixel size is the same at every width and mode, so only the view it was taken from is promised.
      return held(trial, place, { operations: [...made.batch.operations, { kind: "SetLayoutItem", id: parseId(id), set: { size_rel: Object.keys(rest).length ? rest : null } }] }, { views: (name) => name === "as is at 1000" });
    },
  },
  {
    name: "a side made a percent that keeps it",
    // A percent on a layer of a component's source is meant to reach the copies of other sizes: those are left out.
    places: (document) => nodesOf(document).filter((node) => node.parent_id && !node.placement && node.kind !== "instance" && !followed(document).has(node.id.value)).flatMap((node) => (["width", "height"] as const).filter((side) => !node.size_rel?.[side]).map((side) => `${node.id.value} ${side}`)),
    run(trial, place) {
      const [id, side] = place.split(" ") as [string, "width" | "height"];
      const node = nodeOf(doc(trial.store), id)!;
      const parent = nodeOf(doc(trial.store), node.parent_id!.value)!;
      if (parent.size_mode[side === "width" ? 0 : 1] === "hug") return null;
      // A row of a grid is as high as its layers: a percent of it asks for the content, not for the drawn height. And a
      // layer that fills has a line of a wrap for itself, where one with a percent stands among the others.
      if (side === "height" && parent.layout.kind === "grid") return null;
      if (parent.layout.kind === "wrap" && node.size_mode[side === "width" ? 0 : 1] === "fill") return null;
      // As the inspector does it: the drawn side, and the room the engine takes the percent of.
      const page = F.pageOf(doc(trial.store));
      const drawn = shownGeometry(page, node, trial.scene);
      const room = percentRoom(doc(trial.store), page, node, parent, "parent", side === "width" ? 0 : 1, trial.scene);
      const percent = percentThatKeeps(drawn[side], room);
      return held(trial, place, setLayoutItemBatch(doc(trial.store), parseId(id), { size_rel: { ...node.size_rel, [side]: { percent, of: "parent" } } }), { pixels: false, slack: 0.01, views: (name) => name === "as is at 1000" });
    },
  },
  {
    name: "auto layout or grid switched off",
    // A layout of a component's source changes the copies too, which is what editing a component means.
    places: (document) => nodesOf(document).filter((node) => node.layout.kind !== "none" && !followed(document).has(node.id.value)).map((node) => node.id.value),
    run(trial, id) {
      const made = setLayoutCommand({ document: doc(trial.store), pageId: "pg", id, layout: { kind: "none" }, drawn: trial.scene });
      // Positions are one for all widths and modes, so the view they were taken from is the one promised; layers may
      // be painted in another order than cells were, so the boxes are compared and not the edges.
      return made.ok ? held(trial, `${id} ${nodeOf(doc(trial.store), id)!.layout.kind}`, made.batch, { pixels: false, views: (name) => name === "as is at 1000" }) : null;
    },
  },
  {
    name: "rename a layer",
    places: (document) => nodesOf(document).map((node) => node.id.value),
    run(trial, id) {
      const made = updateNodeCommand({ document: doc(trial.store), pageId: "pg", id, patch: { name: "Renamed layer" } });
      return made.ok ? held(trial, id, made.batch) : null;
    },
  },
  {
    name: "rename a component, set axis, value, slot, variable, collection, mode, style, page, width range",
    places: (document) => [
      ...document.components.map((component) => `component ${component.id.value}`),
      ...document.components.filter((component) => component.slots?.length).map((component) => `slot ${component.id.value}`),
      ...(document.component_sets ?? []).flatMap((set) => [`axis ${set.id.value}`, `value ${set.id.value}`, `set ${set.id.value}`]),
      ...document.tokens.map((token) => `token ${token.id.value}`),
      "collection col", "mode col", "page pg", "range narrow",
      ...(document.styles ?? []).map((style) => `style ${style.id.value}`),
    ],
    run(trial, place) {
      const [kind, id] = place.split(" ") as [string, string];
      const document = doc(trial.store);
      let operations: Operation[] | null = null;
      if (kind === "component") {
        const made = updateComponentCommand({ document, id, patch: { name: "Renamed component" } });
        operations = made.ok ? made.batch.operations : null;
      } else if (kind === "slot") {
        const component = document.components.find((item) => item.id.value === id)!;
        operations = [{ kind: "UpdateComponent", id: parseId(id), patch: { slots: component.slots!.map((slot) => ({ ...slot, name: "Renamed slot" })) } }];
      } else if (kind === "set" || kind === "axis" || kind === "value") {
        const set = document.component_sets!.find((item) => item.id.value === id)!;
        operations = kind === "value"
          ? [renameValue(set, 0, set.axes[0]!.values[0]!, "Renamed value")]
          : kind === "set"
            ? [{ kind: "UpdateComponentSet", id: parseId(id), patch: { name: "Renamed set" } }]
            : [{ kind: "UpdateComponentSet", id: parseId(id), patch: { axes: set.axes.map((axis, at) => at === 0 ? { ...axis, name: "Renamed axis" } : axis) }, confirm: true }];
      } else if (kind === "token") operations = [{ kind: "UpdateToken", id: parseId(id), patch: { name: "renamed.variable" } }];
      else if (kind === "collection") operations = [{ kind: "UpdateTokenCollection", id: parseId(id), patch: { name: "Renamed collection" } }];
      else if (kind === "mode") operations = [{ kind: "UpdateTokenCollection", id: parseId(id), patch: { modes: [{ id: "day", name: "Renamed day" }, { id: "night", name: "Renamed night" }] } }];
      else if (kind === "style") operations = [{ kind: "UpdateStyle", id: parseId(id), patch: { name: "Renamed style" } }];
      else if (kind === "range") operations = [{ kind: "UpdateBreakpoint", breakpoint: { ...document.manifest.breakpoints![0]!, name: "Renamed range" } }];
      else if (kind === "page") {
        const made = renamePageCommand({ document, pageId: id, name: "Renamed page" });
        operations = made.ok ? made.batch.operations : null;
      }
      return operations ? held(trial, place, { operations }) : null;
    },
  },
  {
    name: "publish the library and pin the release",
    places: () => ["1.0.0"],
    run(trial, version) {
      if (!F.send(trial.store, { operations: [{ kind: "PublishLibraryRelease", version }] }).ok) return null;
      return held(trial, version, { operations: [{ kind: "PinLibraryRelease", version }] });
    },
  },
];
