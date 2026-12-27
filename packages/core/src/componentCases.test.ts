// V5-F10: both cores answer these component cases the same way; see `component_cases.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, resolveInstance, type Document, type Operation } from "./index";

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
}
const file = JSON.parse(readFileSync(new URL("./__fixtures__/component-cases.json", import.meta.url), "utf8")) as { document: unknown; cases: Case[] };

function drawnLayer(document: Document, instanceId: string, templateId: string, fields: string[]): Record<string, unknown> {
  const instance = document.manifest.pages[0]!.nodes.find((node) => node.id.value === instanceId)!;
  const node = resolveInstance(document, instance).resolved_nodes.find((item) => item.template_node_id.value === templateId)?.node;
  const values: Record<string, unknown> = {
    characters: node?.text?.characters,
    visible: node?.visible,
    component: node?.component_ref?.value,
    width: node?.geometry.width,
  };
  return Object.fromEntries(fields.map((field) => [field, values[field] ?? null]));
}

/** The fixture writes ids as texts, as a project file does. */
const ID_KEYS = ["instance_id", "component_id", "target_component_id", "node_id", "page_id"];
const withIds = (operation: Record<string, unknown>): Operation =>
  Object.fromEntries(
    Object.entries(operation).map(([key, value]) => {
      if (key === "instance_ids") return [key, (value as string[]).map((id) => parseId(id))];
      return [key, typeof value === "string" && (key === "id" || ID_KEYS.includes(key)) ? parseId(value) : value];
    }),
  ) as unknown as Operation;

/** A new component is written as in a file, so it is read as one, after those the case made before it. */
function created(operation: Record<string, unknown>, before: unknown[]): Operation {
  const base = file.document as { components: unknown[] };
  before.push(operation.component);
  const parsed = parseDocumentJson(JSON.stringify({ ...base, components: [...base.components, ...before] }));
  if (!parsed.ok) throw parsed.error;
  return { kind: "CreateComponent", component: parsed.value.components.at(-1)! };
}

/** A patch of a layer of a component names it by its id, a text in the fixture. */
function patched(operation: Record<string, unknown>): Operation {
  const patch = operation.patch as { node_patches: Array<{ id: string; patch: unknown }> };
  const node_patches = patch.node_patches.map((item) => ({ ...item, id: parseId(item.id) }));
  return { kind: "UpdateComponent", id: parseId(operation.id as string), patch: { ...patch, node_patches } } as Operation;
}

/** A new page layer is written as in a file, so it is read as one; its place in the tree is set after. */
function placed(operation: Record<string, unknown>, components: unknown[]): Operation {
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
function added(operation: Record<string, unknown>): Operation {
  const base = file.document as { tokens?: unknown[] };
  const parsed = parseDocumentJson(JSON.stringify({ ...base, tokens: [...(base.tokens ?? []), operation.token] }));
  if (!parsed.ok) throw parsed.error;
  return { kind: "CreateToken", token: parsed.value.tokens.at(-1)! };
}

describe("the shared component cases", () => {
  it.each(file.cases)("$name", (step) => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const components: unknown[] = [];
    const apply = (operations: Array<Record<string, unknown>>): string => {
      if (operations.length === 0) return "";
      const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: operations.map((item) => (item.kind === "CreateComponent" ? created(item, components) : item.kind === "CreateToken" ? added(item) : item.kind === "CreateNode" ? placed(item, components) : item.kind === "UpdateComponent" && (item.patch as { node_patches?: unknown }).node_patches ? patched(item) : withIds(item))) });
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
