// V5-F10: both cores answer these component cases the same way; see `component_cases.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, planInstanceMigration, resolveInstance, resolveInstanceSlots, slotPlacement, type Document, type Operation } from "./index";

interface Case {
  name: string;
  operations: Array<Record<string, unknown>>;
  /** Operations of a second batch, made after `operations`. */
  then?: Array<Record<string, unknown>>;
  /** The batch of `then` is refused with a text that has this in it. */
  refused?: string;
  /** Fields of page layers after the operations; `null` is a field the layer does not have. */
  layers?: Record<string, Record<string, unknown>>;
  /** The same for layers that may stand inside a component. */
  nodes?: Record<string, Record<string, unknown>>;
  /** The properties of components after the operations, by id of the component. */
  properties?: Record<string, unknown[]>;
  /** What the layers of a component look like inside an instance, by instance and layer of the component. */
  drawn?: Record<string, Record<string, Record<string, unknown>>>;
  /** The codes an instance is drawn with. */
  diagnostics?: Record<string, string[]>;
  /** The marks of the slots of an instance, by the name of the slot. */
  marks?: Record<string, Record<string, unknown>>;
  /** Which example layers an instance leaves out, and which content goes into which slot frame. */
  placed?: Record<string, { hidden: string[]; into: Record<string, string[]> }>;
  /** The roots of the first page, in their order. */
  roots?: string[];
  /** The ids of the components after the operations, in their order. */
  components?: string[];
  /** The preferred components of the slots of a component. */
  slots?: Record<string, Array<string[] | null>>;
}
interface CaseFile {
  document: unknown;
  cases: Case[];
}
const read = (name: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8")) as CaseFile;

function drawnLayer(document: Document, instanceId: string, templateId: string, fields: string[]): Record<string, unknown> {
  const instance = document.manifest.pages[0]!.nodes.find((node) => node.id.value === instanceId)!;
  const node = resolveInstance(document, instance).resolved_nodes.find((item) => item.template_node_id.value === templateId)?.node;
  const values: Record<string, unknown> = {
    characters: node?.text?.characters,
    language: node?.text?.language,
    visible: node?.visible,
    component: node?.component_ref?.value,
    width: node?.geometry.width,
  };
  return Object.fromEntries(fields.map((field) => [field, values[field] ?? null]));
}

/** The fixture writes ids as texts, as a project file does. */
const ID_KEYS = ["instance_id", "component_id", "target_component_id", "node_id", "page_id", "parent_id"];
function idsRead(value: unknown, key = ""): unknown {
  if (typeof value === "string") return key === "id" || ID_KEYS.includes(key) ? parseId(value) : value;
  if (Array.isArray(value)) return value.map((item) => idsRead(item));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, idsRead(item, name)]));
}
// Only the set operations hold ids further down; other values are left as written.
const withIds = (operation: Record<string, unknown>): Operation =>
  (String(operation.kind).endsWith("ComponentSet")
    ? idsRead(operation)
    : Object.fromEntries(
        Object.entries(operation).map(([key, value]) => {
          if (key === "instance_ids") return [key, (value as string[]).map((id) => parseId(id))];
          return [key, typeof value === "string" && (key === "id" || ID_KEYS.includes(key)) ? parseId(value) : value];
        }),
      )) as unknown as Operation;

/** A new component is written as in a file, so it is read as one, after those the case made before it. */
function created(file: CaseFile, operation: Record<string, unknown>, before: unknown[]): Operation {
  const base = file.document as { components: unknown[] };
  before.push(operation.component);
  const parsed = parseDocumentJson(JSON.stringify({ ...base, components: [...base.components, ...before] }));
  if (!parsed.ok) throw parsed.error;
  return { kind: "CreateComponent", component: parsed.value.components.at(-1)! };
}

/** New slots are written as in a file, so they are read as such. */
function reslotted(operation: Record<string, unknown>): Operation {
  const patch = operation.patch as { slots: Array<{ node_id: string; allowed_components?: string[]; preferred?: string[] }> };
  const ids = (list: string[] | undefined) => list?.map((item) => parseId(item));
  const slots = patch.slots.map((slot) => ({
    ...slot,
    node_id: parseId(slot.node_id),
    ...(slot.allowed_components ? { allowed_components: ids(slot.allowed_components) } : {}),
    ...(slot.preferred ? { preferred: ids(slot.preferred) } : {}),
  }));
  return { ...(withIds(operation) as object), patch: { ...patch, slots } } as Operation;
}

/** New layers of a component are written as in a file, so they are read as such. */
function relayered(file: CaseFile, operation: Record<string, unknown>): Operation {
  const patch = operation.patch as { nodes: unknown[] };
  const base = file.document as { components: Array<{ id: string }> };
  const components = base.components.map((component) => (component.id === operation.id ? { ...component, nodes: patch.nodes, overrides_whitelist: [], properties: [], variants: [], variant_axes: [] } : component));
  const parsed = parseDocumentJson(JSON.stringify({ ...base, components }));
  if (!parsed.ok) throw parsed.error;
  const nodes = parsed.value.components.find((component) => component.id.value === operation.id)!.nodes;
  return { ...(withIds(operation) as object), patch: { ...patch, nodes } } as Operation;
}

/** A new layer is written as in a file, so it is read as one. */
function createdLayer(file: CaseFile, operation: Record<string, unknown>): Operation {
  const base = file.document as { manifest: { pages: Array<{ nodes: unknown[] }> } };
  const node = operation.node as { id: string; parent_id: string | null; children: string[] };
  // Read alone at the root of an empty page: its parent and children are put back afterwards.
  const alone = { ...base, manifest: { ...base.manifest, pages: [{ ...base.manifest.pages[0]!, nodes: [{ ...node, parent_id: null, children: [] }], ordered_root_ids: [node.id] }] } };
  const parsed = parseDocumentJson(JSON.stringify(alone));
  if (!parsed.ok) throw parsed.error;
  const read = parsed.value.manifest.pages[0]!.nodes[0]!;
  read.parent_id = node.parent_id === null ? null : parseId(node.parent_id);
  read.children = node.children.map((child) => parseId(child));
  return { kind: "CreateNode", node: read };
}

/** A patch of a layer of a component names it by its id, a text in the fixture. */
function patched(operation: Record<string, unknown>): Operation {
  const patch = operation.patch as { node_patches: Array<{ id: string; patch: unknown }> };
  const node_patches = patch.node_patches.map((item) => ({ ...item, id: parseId(item.id) }));
  return { kind: "UpdateComponent", id: parseId(operation.id as string), patch: { ...patch, node_patches } } as Operation;
}

/** A new page layer is written as in a file, so it is read as one; its place in the tree is set after. */
function placed(file: CaseFile, operation: Record<string, unknown>, components: unknown[]): Operation {
  const base = structuredClone(file.document) as { components: unknown[]; manifest: { pages: Array<{ nodes: unknown[]; ordered_root_ids: string[] }> } };
  const node = operation.node as { id: string; parent_id: string | null; children: string[] };
  base.components.push(...components);
  base.manifest.pages[0]!.nodes.push({ ...node, parent_id: null, children: [] });
  base.manifest.pages[0]!.ordered_root_ids.push(node.id);
  const parsed = parseDocumentJson(JSON.stringify(base));
  if (!parsed.ok) throw parsed.error;
  return {
    kind: "CreateNode",
    page_id: parseId(operation.page_id as string),
    node: { ...parsed.value.manifest.pages[0]!.nodes.at(-1)!, parent_id: node.parent_id === null ? null : parseId(node.parent_id), children: node.children.map((child) => parseId(child)) },
  };
}

/** A new token is written as in a file, so it is read as one. */
function added(file: CaseFile, operation: Record<string, unknown>): Operation {
  const base = file.document as { tokens?: unknown[] };
  const parsed = parseDocumentJson(JSON.stringify({ ...base, tokens: [...(base.tokens ?? []), operation.token] }));
  if (!parsed.ok) throw parsed.error;
  return { kind: "CreateToken", token: parsed.value.tokens.at(-1)! };
}

describe.each(["component-cases.json", "component-set-cases.json", "slot-cases.json"])("the shared cases of %s", (name) => {
  const file = read(name);
  it.each(file.cases)("$name", (step) => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const components: unknown[] = [];
    const apply = (operations: Array<Record<string, unknown>>): string => {
      if (operations.length === 0) return "";
      const read = (item: Record<string, unknown>): Operation => {
        if (item.kind === "CreateComponent") return created(file, item, components);
        if (item.kind === "CreateToken") return added(file, item);
        if (item.kind === "CreateNode") return item.page_id ? placed(file, item, components) : createdLayer(file, item);
        const patch = item.patch as { nodes?: unknown; node_patches?: unknown; slots?: unknown } | undefined;
        if (item.kind === "UpdateComponent" && patch?.node_patches) return patched(item);
        if (patch?.slots) return reslotted(item);
        return patch?.nodes ? relayered(file, item) : withIds(item);
      };
      const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: operations.map(read) });
      return applied.ok ? "" : applied.error.message;
    };
    expect(apply(step.operations)).toBe("");
    const refusal = apply(step.then ?? []);
    if (step.refused) expect(refusal).toContain(step.refused);
    else expect(refusal).toBe("");
    const layers = store.getDocument().manifest.pages[0]!.nodes;
    for (const [id, expected] of Object.entries(step.layers ?? {})) {
      const layer = layers.find((node) => node.id.value === id) as unknown as Record<string, unknown> | undefined;
      const found = Object.fromEntries(
        Object.keys(expected).map((key) => {
          const value = layer?.[key] ?? null;
          if (key === "children") return [key, (value as { value: string }[] | null)?.map((child) => child.value) ?? null];
          return [key, key === "component_ref" || key === "parent_id" ? ((value as { value: string } | null)?.value ?? null) : value];
        }),
      );
      expect(found, id).toEqual(expected);
    }
    const every = [...layers, ...store.getDocument().components.flatMap((component) => component.nodes)];
    for (const [id, expected] of Object.entries(step.nodes ?? {})) {
      const layer = every.find((node) => node.id.value === id) as unknown as Record<string, unknown> | undefined;
      expect(Object.fromEntries(Object.keys(expected).map((key) => [key, layer?.[key] ?? null])), id).toEqual(expected);
    }
    for (const [id, expected] of Object.entries(step.diagnostics ?? {})) {
      const instance = layers.find((node) => node.id.value === id)!;
      expect(resolveInstance(store.getDocument(), instance).diagnostics.map((item) => item.code), id).toEqual(expected);
    }
    const after = store.getDocument();
    for (const [id, expected] of Object.entries(step.marks ?? {})) {
      const instance = layers.find((node) => node.id.value === id)!;
      const found = Object.fromEntries(resolveInstanceSlots(after, instance).slots.map((slot) => [slot.name, slot.marks ?? {}]));
      expect(found, id).toEqual(expected);
    }
    for (const [id, expected] of Object.entries(step.placed ?? {})) {
      const instance = layers.find((node) => node.id.value === id)!;
      const component = after.components.find((item) => item.id.value === instance.component_ref!.value)!;
      const placement = slotPlacement(component, instance.children.map((child) => layers.find((node) => node.id.value === child.value)!));
      expect({ hidden: [...placement.hidden].sort(), into: Object.fromEntries(placement.into) }, id).toEqual(expected);
    }
    if (step.roots) expect(after.manifest.pages[0]!.ordered_root_ids.map((root) => root.value)).toEqual(step.roots);
    if (step.components) expect(after.components.map((component) => component.id.value)).toEqual(step.components);
    for (const [id, expected] of Object.entries(step.slots ?? {})) {
      const component = after.components.find((item) => item.id.value === id)!;
      expect((component.slots ?? []).map((slot) => slot.preferred?.map((item) => item.value) ?? null), id).toEqual(expected);
    }
    for (const [id, expected] of Object.entries(step.properties ?? {})) {
      expect(store.getDocument().components.find((component) => component.id.value === id)?.properties, id).toEqual(expected);
    }
    for (const [instance, expected] of Object.entries(step.drawn ?? {})) {
      for (const [layer, fields] of Object.entries(expected)) {
        expect(drawnLayer(store.getDocument(), instance, layer, Object.keys(fields)), `${instance} ${layer}`).toEqual(fields);
      }
    }
  });
});

// The refusal of TypeScript also carries the instances it speaks of, which a panel lists before it asks.
describe("a refused deletion of a variant", () => {
  it("lists the instances that only lose values, when none uses the variant", () => {
    const file = read("component-set-cases.json");
    const step = file.cases.find((item) => item.name === "deleting a variant that nothing uses says which waiting values go with it")!;
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const run = (operations: Array<Record<string, unknown>>) => store.applyBatch({ expected_revision: store.getRevision(), operations: operations.map(withIds) });
    expect(run(step.operations).ok).toBe(true);
    const refused = run(step.then!);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.details).toMatchObject({ instance_ids: ["one"] });
  });
});

describe("migrating an instance to another variant of its set", () => {
  const file = read("component-set-cases.json");
  const step = file.cases.find((item) => item.name === "a migration to another variant of the set follows the rules of a switch")!;
  const after = (last: Record<string, unknown>) => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    for (const operations of [step.operations, [last]]) {
      const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: operations.map(withIds) });
      expect(applied.ok ? "" : applied.error.message).toBe("");
    }
    return store.getDocument();
  };

  it("leaves the instance as a switch does, and plans it without a conflict", () => {
    const switched = after({ kind: "SetInstanceVariant", instance_id: "one", variant: { Tone: "Ghost" } });
    const migrated = after(step.then![0]!);
    expect(migrated.manifest.pages[0]!.nodes).toEqual(switched.manifest.pages[0]!.nodes);
    const plan = planInstanceMigration(after({ kind: "SetOverride", instance_id: "one", key: "ps-icon.visible", value: false }), {
      instance_ids: [parseId("one")],
      target_component_id: parseId("ghost-s"),
      field_map: [],
    });
    expect(plan.ok && plan.value.blocked).toBe(false);
    expect(plan.ok && plan.value.instances[0]).toMatchObject({ conflicts: [], resting: ["ps-icon.visible"], result_overrides: { "gs-label.text.characters": "Hi" } });
  });
});
