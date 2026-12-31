import {
  componentLayersFrom,
  componentsInUse,
  componentWithUsableText,
  createId,
  defaultOverrideKeys,
  defaultVariantMap,
  detectComponentCycles,
  resolveInstance,
  slotComponent,
  validateComponentDefinition,
  validateOverrideEntry,
  validateVariantSelection,
  type Component,
  type ComponentVariant,
  type Document,
  type Geometry,
  type Node,
  type Operation,
  type VariantAxis,
} from "@layouthero/core";
import type { ComponentPatch, MigrationFieldMapEntry } from "@layouthero/core";
import { PINNED_FONT_ID, validateComponentDeprecation } from "@layouthero/core";
import { selectionBlockIn } from "./selection.ts";
import { shownPage } from "./drawnRange.ts";
import type { SceneBox } from "./types.ts";
import { byId } from "./byId.ts";
import type { CanvasBatch } from "./types.ts";
import { storedDocumentOf } from "./boundValues.ts";
import { sourceOperations } from "./componentSourceCommand.ts";
import { createNodeCommand } from "./frameCommand.ts";
import { translateNow, type MessageKey } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";
import { layerKindText } from "../i18n/layerKind.ts";
import { variableKeyProperty } from "./variableEdits.ts";

export type ComponentCommandResult =
  | { ok: true; batch: CanvasBatch; componentId?: string; instanceId?: string }
  | { ok: false; message: string };

function batch(document: Document, operations: Operation[]): CanvasBatch {
  return { expected_revision: document.manifest.revision, operations };
}

/** Why a value of an instance is refused, in words: the text of the core holds keys and ids. */
const refusedOverride = (reason: string): string =>
  translateNow(reason.includes("overrides_whitelist") ? "cmdErr.OVERRIDE_LOCKED" : "cmdErr.INVALID_OVERRIDE");

export type BuildComponentResult =
  | { ok: true; component: Component; componentId: string }
  | { ok: false; message: string };

/** Builds one component from a layer, without a batch, so several can go in one. */
export function buildComponentFromNode(input: {
  document: Document;
  pageId: string;
  sourceNodeId: string;
  /** How large the layer is on the page: a component of a layer that fills its frame is that large. */
  drawn?: { width: number; height: number } | undefined;
  name: string;
  group?: string | null;
  overridesWhitelist?: string[];
  variantAxes?: VariantAxis[] | null;
  variants?: ComponentVariant[] | null;
}): BuildComponentResult {
  const page = storedDocumentOf(input.document).manifest.pages.find((p) => p.id.value === input.pageId);
  const sourceNode = page?.nodes.find((n) => n.id.value === input.sourceNodeId);
  if (!page || !sourceNode) {
    return { ok: false, message: translateNow("cmd.component.nieZnalezionoWarstwyZrodlowej", { sourceNodeId: input.sourceNodeId }) };
  }
  if (sourceNode.kind === "instance") {
    return { ok: false, message: translateNow("cmd.component.nieMoznaUtworzycKomponentuBezposrednio") };
  }
  const compName = input.name.trim();
  if (compName.length === 0) {
    return { ok: false, message: translateNow("cmd.component.nazwaKomponentuNieMozeByc") };
  }
  const compId = createId();
  // The ids tie the component to these layers: they are its source from now on.
  const nodes = componentLayersFrom(compId.value, page, sourceNode, input.drawn);
  const rootId = nodes[0]!.id;

  const defaultWhitelist =
    input.overridesWhitelist && input.overridesWhitelist.length > 0
      ? input.overridesWhitelist
      : defaultOverrideKeys(nodes, rootId.value);

  const component: Component = {
    id: compId,
    name: compName,
    root_node_id: rootId,
    nodes,
    overrides_whitelist: defaultWhitelist,
    ...(input.group && input.group.trim().length > 0 ? { group: input.group.trim() } : {}),
    ...(input.variantAxes && input.variantAxes.length > 0 ? { variant_axes: input.variantAxes } : {}),
    ...(input.variants && input.variants.length > 0 ? { variants: input.variants } : {}),
  };

  const valid = validateComponentDefinition(component, input.document.tokens);
  if (!valid.ok) {
    return { ok: false, message: valid.message };
  }
  const cycle = componentCycleMessage([...input.document.components, component], input.document);
  if (cycle) return { ok: false, message: cycle };

  return { ok: true, component: componentWithUsableText(component), componentId: compId.value };
}

/** The name a component made from a layer is saved with: the layer's, and for a layer without one "Component", numbered when it is taken. */
export function newComponentName(layerName: string, taken: ReadonlySet<string>): string {
  const own = layerName.trim();
  if (own) return own;
  const base = translateNow("complib.defaultName");
  for (let number = 1; ; number += 1) {
    const name = number === 1 ? base : `${base} ${number}`;
    if (!taken.has(name)) return name;
  }
}

export function createComponentFromNodeCommand(input: Parameters<typeof buildComponentFromNode>[0]): ComponentCommandResult {
  const built = buildComponentFromNode(input);
  if (!built.ok) return built;
  return {
    ok: true,
    componentId: built.componentId,
    batch: batch(input.document, [{ kind: "CreateComponent", component: built.component }]),
  };
}

/** UX11: readable cycle message (component names, not ids) or null when the graph is acyclic. */
export function componentCycleMessage(
  components: readonly Component[],
  document: Pick<Document, "components">,
): string | null {
  const cycles = detectComponentCycles(components);
  if (cycles.length === 0) return null;
  const name = (id: string) =>
    components.find((c) => c.id.value === id)?.name ??
    document.components.find((c) => c.id.value === id)?.name ??
    id;
  const chain = cycles[0]!.chain.map((id) => name(id.value)).join(" → ");
  return translateNow("cmd.component.cykl", { chain });
}

export function updateComponentCommand(input: {
  document: Document;
  id: string;
  patch: ComponentPatch;
}): ComponentCommandResult {
  const existing = input.document.components.find((c) => c.id.value === input.id);
  if (!existing) {
    return { ok: false, message: translateNow("cmd.component.nieZnalezionoKomponentu", { id: input.id }) };
  }
  const candidate: Component = JSON.parse(JSON.stringify(existing)) as Component;
  if (input.patch.name !== undefined) candidate.name = input.patch.name.trim();
  if (input.patch.group !== undefined) {
    if (input.patch.group === null || input.patch.group.trim().length === 0) {
      delete candidate.group;
    } else {
      candidate.group = input.patch.group.trim();
    }
  }
  if (input.patch.overrides_whitelist !== undefined) {
    candidate.overrides_whitelist = input.patch.overrides_whitelist;
  }
  if (input.patch.variant_axes !== undefined) {
    if (input.patch.variant_axes === null) {
      delete candidate.variant_axes;
    } else {
      candidate.variant_axes = input.patch.variant_axes;
    }
  }
  if (input.patch.variants !== undefined) {
    if (input.patch.variants === null) {
      delete candidate.variants;
    } else {
      candidate.variants = input.patch.variants;
    }
  }
  if (input.patch.deprecation !== undefined) {
    if (input.patch.deprecation === null) {
      delete candidate.deprecation;
    } else {
      candidate.deprecation = input.patch.deprecation;
      const depError = validateComponentDeprecation(candidate, input.document.components);
      if (depError) return { ok: false, message: depError };
    }
  }
  const valid = validateComponentDefinition(candidate, input.document.tokens);
  if (!valid.ok) {
    return { ok: false, message: valid.message };
  }
  return {
    ok: true,
    componentId: existing.id.value,
    batch: batch(input.document, [
      { kind: "UpdateComponent", id: { value: existing.id.value }, patch: input.patch },
      ...sourceOperations(input.document, existing, input.patch.node_patches),
    ]),
  };
}

export function createInstanceCommand(input: {
  document: Document;
  pageId: string;
  componentId: string;
  parentId?: string | null;
  name?: string;
  geometry?: Geometry;
  variant?: Record<string, string>;
  overrides?: Record<string, unknown>;
  /** Under an instance: the id of the slot the new one goes into. */
  slot?: string;
}): ComponentCommandResult {
  // The components in use: under a pin a component the live document no longer holds still inserts, as the pinned release has it.
  const comp = componentsInUse(input.document).find((c) => c.id.value === input.componentId);
  if (!comp) {
    return { ok: false, message: translateNow("cmd.component.nieZnalezionoKomponentu2", { componentId: input.componentId }) };
  }
  const variantRes = validateVariantSelection(comp, input.variant ?? {});
  if (!variantRes.ok) {
    // A sentence from the catalog, never the core's developer text.
    return { ok: false, message: translateNow("cmdErr.INVALID_VARIANT") };
  }
  for (const [k, v] of Object.entries(input.overrides ?? {})) {
    const ov = validateOverrideEntry(comp, k, v, input.document.tokens);
    if (!ov.ok) return { ok: false, message: refusedOverride(ov.error) };
  }
  const instId = createId();
  return {
    ok: true,
    componentId: comp.id.value,
    instanceId: instId.value,
    batch: batch(input.document, [
      {
        kind: "CreateInstance",
        id: instId,
        component_id: { value: comp.id.value },
        page_id: { value: input.pageId },
        ...(input.parentId ? { parent_id: { value: input.parentId } } : {}),
        ...(input.slot ? { slot: input.slot } : {}),
        ...(input.name ? { name: input.name } : {}),
        ...(input.geometry ? { geometry: input.geometry } : {}),
        ...(Object.keys(variantRes.value).length > 0 ? { variant: variantRes.value } : {}),
        ...(input.overrides && Object.keys(input.overrides).length > 0
          ? { overrides: input.overrides }
          : {}),
      },
    ]),
  };
}

export function setInstanceVariantCommand(input: {
  document: Document;
  pageId: string;
  instanceId: string;
  variant: Record<string, string>;
}): ComponentCommandResult {
  const page = input.document.manifest.pages.find((p) => p.id.value === input.pageId);
  const inst = page?.nodes.find((n) => n.id.value === input.instanceId);
  if (!inst || inst.kind !== "instance") {
    return { ok: false, message: translateNow("cmd.component.nieZnalezionoInstancji", { instanceId: input.instanceId }) };
  }
  if (!inst.component_ref) {
    return { ok: false, message: translateNow("cmd.component.instancjaNieMaZrodlaMissing", { name: inst.name }) };
  }
  const comp = input.document.components.find((c) => c.id.value === inst.component_ref!.value);
  if (!comp) {
    return {
      ok: false,
      message: translateNow("cmd.component.brakKomponentuZrodlowegoMissingSource", { componentRef: inst.component_ref.value }),
    };
  }
  const merged = { ...(inst.variant ?? {}), ...input.variant };
  const valid = validateVariantSelection(comp, merged);
  if (!valid.ok) {
    return { ok: false, message: refusedOverride(valid.error) };
  }
  return {
    ok: true,
    instanceId: inst.id.value,
    componentId: comp.id.value,
    batch: batch(input.document, [
      { kind: "SetInstanceVariant", instance_id: { value: inst.id.value }, variant: valid.value },
    ]),
  };
}

export function setInstanceOverrideCommand(input: {
  document: Document;
  pageId: string;
  instanceId: string;
  key: string;
  value: unknown;
}): ComponentCommandResult {
  const page = input.document.manifest.pages.find((p) => p.id.value === input.pageId);
  const inst = page?.nodes.find((n) => n.id.value === input.instanceId);
  if (!inst || inst.kind !== "instance") {
    return { ok: false, message: translateNow("cmd.component.nieZnalezionoInstancji", { instanceId: input.instanceId }) };
  }
  if (!inst.component_ref) {
    return { ok: false, message: translateNow("cmd.component.instancjaNieMaZrodlaMissing", { name: inst.name }) };
  }
  const comp = input.document.components.find((c) => c.id.value === inst.component_ref!.value);
  if (!comp) {
    return {
      ok: false,
      message: translateNow("cmd.component.brakKomponentuZrodlowegoMissingSource", { componentRef: inst.component_ref.value }),
    };
  }
  const valid = validateOverrideEntry(comp, input.key, input.value, input.document.tokens, input.document.components, inst.overrides);
  if (!valid.ok) {
    return { ok: false, message: refusedOverride(valid.error) };
  }
  return {
    ok: true,
    instanceId: inst.id.value,
    componentId: comp.id.value,
    batch: batch(input.document, [
      {
        kind: "SetOverride",
        instance_id: { value: inst.id.value },
        key: input.key,
        value: input.value,
      },
    ]),
  };
}

export function resetInstanceOverrideCommand(input: {
  document: Document;
  instanceId: string;
  /** One key, or several that go in one step; none resets everything. */
  key?: string | string[] | null;
}): ComponentCommandResult {
  const keys = typeof input.key === "string" ? [input.key] : (input.key ?? []);
  const reset = (key?: string): Operation => ({ kind: "ResetOverride", instance_id: { value: input.instanceId }, ...(key ? { key } : {}) });
  return {
    ok: true,
    instanceId: input.instanceId,
    batch: batch(input.document, keys.length > 0 ? keys.map(reset) : [reset()]),
  };
}

export function detachInstanceCommand(input: {
  document: Document;
  instanceId: string;
}): ComponentCommandResult {
  return {
    ok: true,
    instanceId: input.instanceId,
    batch: batch(input.document, [
      { kind: "DetachInstance", instance_id: { value: input.instanceId } },
    ]),
  };
}

/** The selected instances that have a side of their own, locked layers left out. */
export function ownSizeInstances(document: Document, pageId: string, nodeIds: readonly string[], sceneNodes?: readonly SceneBox[] | null): Node[] {
  const page = storedDocumentOf(document).manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return [];
  const nodes = byId(page.nodes);
  const shown = byId(shownPage(document, page, sceneNodes).nodes);
  return nodeIds.flatMap((id) => {
    const node = nodes.get(id);
    return node?.kind === "instance" && node.own_size?.some(Boolean) && selectionBlockIn(shown, id).ok ? [node] : [];
  });
}

/** The sides that are own over the selected instances, or null when none has one. */
export function ownSidesOfSelection(document: Document, pageId: string, nodeIds: readonly string[], sceneNodes?: readonly SceneBox[] | null): [boolean, boolean] | null {
  const instances = ownSizeInstances(document, pageId, nodeIds, sceneNodes);
  if (instances.length === 0) return null;
  return [instances.some((node) => node.own_size?.[0]), instances.some((node) => node.own_size?.[1])];
}

/** Take the own size back from every selected instance that has one, in one batch, one undo. */
export function resetOwnSizeCommand(input: {
  document: Document;
  pageId: string;
  nodeIds: readonly string[];
  /** The boxes of the canvas: they say which width range a screen that fills the view is drawn with. */
  sceneNodes?: readonly SceneBox[] | null | undefined;
}): ComponentCommandResult {
  const instances = ownSizeInstances(input.document, input.pageId, input.nodeIds, input.sceneNodes);
  return {
    ok: true,
    batch: batch(input.document, instances.map((node) => ({ kind: "UpdateNode" as const, id: node.id, patch: { own_size: null } as const }))),
  };
}

/**
 * A text added to a slot is as large as its words, so it squeezes nothing beside it in a row. In a column with a
 * width of its own it fills that width, so that longer words break there instead of running out of it.
 */
function slotTextSize(input: { document: Document; pageId: string; instanceId: string; slot?: string }): Node["size_mode"] {
  const instance = input.document.manifest.pages
    .find((page) => page.id.value === input.pageId)
    ?.nodes.find((node) => node.id.value === input.instanceId);
  if (!instance?.component_ref) return ["hug", "hug"];
  const component = slotComponent(input.document, instance.component_ref.value);
  const root = component?.root_node_id.value;
  // The content of a slot with an id stands in the slot's frame, other content in the root of the component.
  const frameId = (input.slot !== undefined && component?.slots?.find((item) => item.id === input.slot)?.node_id.value) || root;
  const frame = resolveInstance(input.document, instance).resolved_nodes.find((layer) => layer.template_node_id.value === frameId);
  const own = frame?.node.size_mode[0];
  const width = frameId === root && (own === "fill" || instance.size_mode[0] === "fill") ? instance.size_mode[0] : own;
  return [frame?.effective_layout.kind === "column" && width !== "hug" ? "fill" : "hug", "hug"];
}

/** DS06: add a new node (non-instance kind) as slot content of an instance. */
export function addSlotFillNodeCommand(input: {
  document: Document;
  pageId: string;
  instanceId: string;
  kind: Node["kind"];
  slot?: string;
}): ComponentCommandResult {
  const built = createNodeCommand({
    document: input.document,
    pageId: input.pageId,
    name: translateNow("layer.defaultName.slot", { kind: layerKindText(translateNow, input.kind) }),
    kind: input.kind,
    geometry: { x: 0, y: 0, width: 120, height: 40 },
    ...(input.kind === "text"
      ? { text: { characters: translateNow("layer.defaultText.slot"), font_size: 14, font_id: PINNED_FONT_ID } }
      : {}),
  });
  if (!built.ok) return { ok: false, message: built.message };
  const ops = built.batch.operations.map((op) =>
    op.kind === "CreateNode"
      ? {
          ...op,
          node: {
            ...op.node,
            parent_id: { value: input.instanceId },
            ...(input.kind === "text" ? { size_mode: slotTextSize(input) } : {}),
            ...(input.slot ? { slot: input.slot } : {}),
          },
        }
      : op,
  );
  return {
    ok: true,
    instanceId: input.instanceId,
    batch: { ...built.batch, operations: ops },
  };
}

/** C065: put a layer of slot content where `other`, its neighbour in the same slot, stands. */
export function moveSlotItemCommand(input: {
  document: Document;
  instance: Node;
  id: string;
  other: string;
}): ComponentCommandResult {
  return {
    ok: true,
    batch: batch(input.document, [
      {
        kind: "MoveNode",
        id: { value: input.id },
        parent_id: { value: input.instance.id.value },
        index: input.instance.children.findIndex((child) => child.value === input.other),
      },
    ]),
  };
}

/** DS06: remove slot fill nodes (reset to the component example content). */
export function removeSlotFillCommand(input: {
  document: Document;
  nodeIds: string[];
}): ComponentCommandResult {
  if (input.nodeIds.length === 0) return { ok: false, message: translateNow("cmd.component.slotNieMaWlasnejTresci") };
  return {
    ok: true,
    batch: batch(
      input.document,
      input.nodeIds.map((id) => ({ kind: "DeleteNode" as const, id: { value: id } })),
    ),
  };
}

/** DS08: swap an instance to another component. `confirm` only after the user approved the diff. */
export function swapInstanceCommand(input: {
  document: Document;
  instanceId: string;
  targetComponentId: string;
  confirm: boolean;
}): ComponentCommandResult {
  return {
    ok: true,
    instanceId: input.instanceId,
    componentId: input.targetComponentId,
    batch: batch(input.document, [
      {
        kind: "SwapInstance",
        instance_id: { value: input.instanceId },
        target_component_id: { value: input.targetComponentId },
        ...(input.confirm ? { confirm: true } : {}),
      },
    ]),
  };
}

/** DS13: collective migration of instances to a target component. */
export function migrateInstancesCommand(input: {
  document: Document;
  instanceIds: string[];
  targetComponentId: string;
  fieldMap: MigrationFieldMapEntry[];
  confirm: boolean;
}): ComponentCommandResult {
  if (input.instanceIds.length === 0) {
    return { ok: false, message: translateNow("cmd.component.wybierzCoNajmniejJednaInstancje") };
  }
  return {
    ok: true,
    componentId: input.targetComponentId,
    batch: batch(input.document, [
      {
        kind: "MigrateInstances",
        instance_ids: input.instanceIds.map((value) => ({ value })),
        target_component_id: { value: input.targetComponentId },
        field_map: input.fieldMap.map((e) => ({ ...e })),
        ...(input.confirm ? { confirm: true } : {}),
      },
    ]),
  };
}

/**
 * DS10: merge a duplicate into the canonical component using existing operations:
 * `MigrateInstances` (all instances, empty field map) then `DeleteComponent`.
 */
export function mergeDuplicateCommand(input: {
  document: Document;
  canonicalId: string;
  duplicateId: string;
}): ComponentCommandResult {
  const instanceIds: string[] = [];
  for (const page of input.document.manifest.pages) {
    for (const n of page.nodes) {
      if (n.kind === "instance" && n.component_ref?.value === input.duplicateId) {
        instanceIds.push(n.id.value);
      }
    }
  }
  const operations: Operation[] = [];
  if (instanceIds.length > 0) {
    operations.push({
      kind: "MigrateInstances",
      instance_ids: instanceIds.map((value) => ({ value })),
      target_component_id: { value: input.canonicalId },
      field_map: [],
      confirm: true,
    });
  }
  operations.push({ kind: "DeleteComponent", id: { value: input.duplicateId } });
  return { ok: true, componentId: input.canonicalId, batch: batch(input.document, operations) };
}


const OVERRIDE_PROPERTY_LABELS: Readonly<Record<string, MessageKey>> = {
  "text.characters": "cmd.component.prop.tekst",
  text: "cmd.component.prop.wholeText",
  "text.font_size": "cmd.component.prop.fontSize",
  "text.font_id": "cmd.component.prop.font",
  "text.align": "cmd.component.prop.textAlign",
  "text.line_height": "cmd.component.prop.lineHeight",
  "text.letter_spacing": "cmd.component.prop.letterSpacing",
  "text.language": "cmd.component.prop.language",
  opacity: "cmd.component.prop.opacity",
  typography: "cmd.component.prop.typography",
  "token_bindings.typography": "cmd.component.prop.typographyToken",
  paint: "cmd.component.prop.kolor",
  "token_bindings.fill": "cmd.component.prop.tokenKoloru",
  visible: "cmd.component.prop.widocznosc",
  radius: "cmd.component.prop.promien",
  "token_bindings.radius": "cmd.component.prop.radiusToken",
  name: "cmd.component.prop.name",
  layout: "cmd.component.prop.layout",
  "token_bindings.gap": "cmd.component.prop.gapToken",
  "token_bindings.padding": "cmd.component.prop.paddingToken",
  geometry: "cmd.component.prop.geometry",
  icon: "cmd.component.prop.icon",
};

/** "width token": the choice of a token for a field, named as the other keys are, in small letters. */
function tokenKeyLabel(prop: string): string | null {
  const property = variableKeyProperty(prop);
  if (!property) return null;
  const words = translateNow("inspector.variables.tokenFor", { field: translateNow(`inspector.variables.field.${property}` as MessageKey) });
  return words.charAt(0).toLocaleLowerCase() + words.slice(1);
}

/** Human label for an override/whitelist key: template node names instead of generated ids. */
export function overrideKeyLabel(component: Component, key: string): string {
  const dot = key.indexOf(".");
  const nodeId = dot > 0 ? key.slice(0, dot) : null;
  const node = nodeId ? component.nodes.find((n) => n.id.value === nodeId) : undefined;
  const prop = node ? key.slice(dot + 1) : key;
  const label = OVERRIDE_PROPERTY_LABELS[prop];
  const what = label ? translateNow(label) : (tokenKeyLabel(prop) ?? prop);
  if (node) return `${layerWord(node.name)} — ${what}`;
  return what;
}

/** The same as the name of a field: a word of the app begins with a capital, the name of a layer stays as it is. */
export function overrideFieldLabel(component: Component, key: string): string {
  const label = overrideKeyLabel(component, key);
  return OVERRIDE_PROPERTY_LABELS[key] || tokenKeyLabel(key) ? label.charAt(0).toLocaleUpperCase() + label.slice(1) : label;
}

export type VariantColour = { kind: "token"; tokenId: string } | { kind: "hex"; hex: string };

function hexToSolid(hex: string): { solid: { r: number; g: number; b: number; a: number } } | null {
  const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex.trim());
  if (!m) return null;
  return {
    solid: { r: Number.parseInt(m[1]!, 16), g: Number.parseInt(m[2]!, 16), b: Number.parseInt(m[3]!, 16), a: 255 },
  };
}

function comboKey(combination: Record<string, string>): string {
  return JSON.stringify(Object.keys(combination).sort().map((k) => [k, combination[k]]));
}

/**
 * UX11: add one variant value in a single UpdateComponent. Creates the axis on first use, and
 * always defines every combination (so the default instance stays insertable).
 */
export function addVariantCommand(input: {
  document: Document;
  componentId: string;
  name: string;
  colour: VariantColour;
  axisName?: string;
}): ComponentCommandResult {
  const comp = input.document.components.find((c) => c.id.value === input.componentId);
  if (!comp) {
    return { ok: false, message: translateNow("cmd.component.nieZnalezionoKomponentu2", { componentId: input.componentId }) };
  }
  const name = input.name.trim();
  if (name.length === 0) return { ok: false, message: translateNow("cmd.component.nazwaWariantuPusta") };
  let propertyKey: string;
  let propertyValue: unknown;
  if (input.colour.kind === "token") {
    const wanted = input.colour.tokenId;
    const token = input.document.tokens.find((t) => t.id.value === wanted && t.kind.kind === "color");
    if (!token) return { ok: false, message: translateNow("cmd.component.nieZnalezionoTokenuKoloru") };
    propertyKey = "token_bindings.fill";
    propertyValue = { token_id: token.id.value };
  } else {
    const solid = hexToSolid(input.colour.hex);
    if (!solid) return { ok: false, message: translateNow("cmd.component.niepoprawnyHex") };
    propertyKey = "paint";
    propertyValue = solid;
  }
  const existingAxes = comp.variant_axes ?? [];
  const axisName = input.axisName ?? existingAxes[0]?.name ?? translateNow("cmd.component.osWariant");
  const baseValue = translateNow("cmd.component.wariantPodstawowy");
  const axes: VariantAxis[] =
    existingAxes.length > 0
      ? existingAxes.map((a) => ({ ...a, values: [...a.values] }))
      : [{ name: axisName, values: [baseValue], default_value: baseValue }];
  const axis = axes.find((a) => a.name === axisName);
  if (!axis) return { ok: false, message: translateNow("cmd.component.nieZnalezionoOsi", { axis: axisName }) };
  if (axis.values.includes(name)) {
    return { ok: false, message: translateNow("cmd.component.wariantJuzIstnieje", { name }) };
  }
  axis.values.push(name);

  let combos: Array<Record<string, string>> = [{}];
  for (const ax of axes) {
    const next: Array<Record<string, string>> = [];
    for (const c of combos) for (const v of ax.values) next.push({ ...c, [ax.name]: v });
    combos = next;
    if (combos.length > 256) return { ok: false, message: translateNow("cmd.component.zaDuzoKombinacji") };
  }
  const variants: ComponentVariant[] = (comp.variants ?? []).map((v) => JSON.parse(JSON.stringify(v)) as ComponentVariant);
  const have = new Set(variants.map((v) => comboKey(v.combination)));
  for (const combination of combos) {
    if (have.has(comboKey(combination))) continue;
    variants.push({
      combination,
      properties: combination[axis.name] === name ? { [propertyKey]: propertyValue } : {},
    });
  }
  const built = updateComponentCommand({
    document: input.document,
    id: comp.id.value,
    patch: { variant_axes: axes, variants },
  });
  return built;
}

/** UX11: bind (or unbind) the template root fill to a colour token for every instance. */
export function setComponentFillTokenCommand(input: {
  document: Document;
  componentId: string;
  tokenId: string | null;
}): ComponentCommandResult {
  const comp = input.document.components.find((c) => c.id.value === input.componentId);
  if (!comp) {
    return { ok: false, message: translateNow("cmd.component.nieZnalezionoKomponentu2", { componentId: input.componentId }) };
  }
  const root = comp.nodes.find((n) => n.id.value === comp.root_node_id.value);
  if (!root) return { ok: false, message: translateNow("cmd.component.nieZnalezionoKomponentu2", { componentId: input.componentId }) };
  if (input.tokenId !== null && !input.document.tokens.some((t) => t.id.value === input.tokenId && t.kind.kind === "color")) {
    return { ok: false, message: translateNow("cmd.component.nieZnalezionoTokenuKoloru") };
  }
  const bindings = { ...(root.token_bindings ?? {}) };
  if (input.tokenId === null) delete bindings.fill;
  else bindings.fill = { value: input.tokenId };
  return updateComponentCommand({
    document: input.document,
    id: comp.id.value,
    patch: {
      node_patches: [{ id: comp.root_node_id, patch: { token_bindings: Object.keys(bindings).length > 0 ? bindings : null } }],
    },
  });
}

/** UX11: point a nested template instance at another component; a cycle is rejected before mutation. */
export function retargetNestedInstanceCommand(input: {
  document: Document;
  componentId: string;
  templateNodeId: string;
  targetComponentId: string;
}): ComponentCommandResult {
  const comp = input.document.components.find((c) => c.id.value === input.componentId);
  const node = comp?.nodes.find((n) => n.id.value === input.templateNodeId);
  const target = input.document.components.find((c) => c.id.value === input.targetComponentId);
  if (!comp || !node || node.kind !== "instance" || !target) {
    return { ok: false, message: translateNow("cmd.component.nieZnalezionoKomponentu2", { componentId: input.targetComponentId }) };
  }
  const candidate: Component = JSON.parse(JSON.stringify(comp)) as Component;
  candidate.nodes.find((n) => n.id.value === node.id.value)!.component_ref = { value: target.id.value };
  const cycle = componentCycleMessage(
    input.document.components.map((c) => (c.id.value === comp.id.value ? candidate : c)),
    input.document,
  );
  if (cycle) return { ok: false, message: cycle };
  return updateComponentCommand({
    document: input.document,
    id: comp.id.value,
    patch: { node_patches: [{ id: node.id, patch: { component_ref: { value: target.id.value } } }] },
  });
}

/** UX11: recover an instance whose variant is no longer defined, without detaching or touching overrides. */
export function restoreDefaultVariantCommand(input: {
  document: Document;
  pageId: string;
  instanceId: string;
}): ComponentCommandResult {
  const page = input.document.manifest.pages.find((p) => p.id.value === input.pageId);
  const inst = page?.nodes.find((n) => n.id.value === input.instanceId);
  const comp = inst?.component_ref
    ? input.document.components.find((c) => c.id.value === inst.component_ref!.value)
    : undefined;
  if (!inst || inst.kind !== "instance" || !comp) {
    return { ok: false, message: translateNow("cmd.component.nieZnalezionoInstancji", { instanceId: input.instanceId }) };
  }
  const valid = validateVariantSelection(comp, defaultVariantMap(comp));
  if (!valid.ok) return { ok: false, message: refusedOverride(valid.error) };
  return {
    ok: true,
    instanceId: inst.id.value,
    componentId: comp.id.value,
    batch: batch(input.document, [
      { kind: "SetInstanceVariant", instance_id: { value: inst.id.value }, variant: valid.value },
    ]),
  };
}

/** UX11: re-link an instance with a missing source to an existing component (variant and overrides are kept). */
export function relinkInstanceCommand(input: {
  document: Document;
  instanceId: string;
  targetComponentId: string;
}): ComponentCommandResult {
  if (!input.document.components.some((c) => c.id.value === input.targetComponentId)) {
    return { ok: false, message: translateNow("cmd.component.nieZnalezionoKomponentu2", { componentId: input.targetComponentId }) };
  }
  return {
    ok: true,
    instanceId: input.instanceId,
    componentId: input.targetComponentId,
    batch: batch(input.document, [
      {
        kind: "UpdateNode",
        id: { value: input.instanceId },
        patch: { component_ref: { value: input.targetComponentId } },
      },
    ]),
  };
}
