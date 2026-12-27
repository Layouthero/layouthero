// 0.3.6: an instance's own size (C020) and deep detach (C029). `own_size_cases.rs` reads the same cases.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, toJson, type Operation, planClipboardPaste, serializeClipboard, type Document, type Node } from "./index";

type Wire = Record<string, any>;
interface Case {
  name: string;
  limit?: number;
  /** The native core has no `SwapInstance`. */
  only?: "ts";
  operations: Wire[];
  error?: "VALIDATION" | "LOCKED" | "TOO_LARGE";
  expect?: Record<string, Wire>;
  layers?: Record<string, number>;
  instances?: Record<string, number>;
}

const file = JSON.parse(readFileSync(new URL("./__fixtures__/own-size-cases.json", import.meta.url), "utf8")) as { document: Wire; cases: Case[] };

/** 1 root, 99 instances of 101 layers each, and `extra` layers: an instance of it, expanded to the last layer. */
function withBig(document: Wire, extra: number): Wire {
  const layer = (id: string, parent: string | null, rest: Wire = {}) => ({
    ...structuredClone(document.components[0].nodes[1]), id, name: id, parent_id: parent, ...rest,
  });
  const hundred = Array.from({ length: 100 }, (_, index) => layer(`h-${index}`, "h-root"));
  const uses = Array.from({ length: 99 }, (_, index) => layer(`b-${index}`, "b-root", { kind: "instance", component_ref: "hundred" }));
  const rest = Array.from({ length: extra }, (_, index) => layer(`e-${index}`, "b-root"));
  const inBig = [...uses, ...rest];
  const big = structuredClone(document);
  big.components.push(
    { id: "hundred", name: "hundred", root_node_id: "h-root", overrides_whitelist: [], nodes: [layer("h-root", null, { kind: "frame", children: hundred.map((n) => n.id) }), ...hundred] },
    { id: "big", name: "big", root_node_id: "b-root", overrides_whitelist: [], nodes: [layer("b-root", null, { kind: "frame", children: inBig.map((n) => n.id) }), ...inBig] },
  );
  const page = big.manifest.pages[0];
  page.nodes.push(layer("big-use", null, { kind: "instance", component_ref: "big" }));
  page.ordered_root_ids.push("big-use");
  return big;
}

const ID_FIELDS = ["id", "instance_id", "component_id", "target_component_id"];
/** The fixture writes ids as text, as the native core takes them. */
function operation(wire: Wire): Operation {
  const out: Wire = { ...wire };
  for (const field of ID_FIELDS) if (typeof out[field] === "string") out[field] = parseId(out[field]);
  if (out.kind === "UpdateComponent") out.patch = { node_patches: out.patch.node_patches.map((item: Wire) => ({ id: parseId(item.id), patch: item.patch })) };
  return out as unknown as Operation;
}

const written = (store: DocumentStore): Wire => {
  const out = JSON.parse(toJson(store.getDocument()));
  delete out.manifest.revision;
  delete out.manifest.updated_at;
  return out;
};

/** The page layers under `root`, itself included. */
function under(nodes: Wire[], root: string): Wire[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const out: Wire[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const node = byId.get(stack.pop()!)!;
    out.push(node);
    stack.push(...node.children);
  }
  return out;
}

const CODES: Record<string, string> = { VALIDATION: "VALIDATION", LOCKED: "LOCKED", TOO_LARGE: "VALIDATION" };

describe("own size and deep detach (shared cases)", () => {
  it.each(file.cases)("$name", (item) => {
    const source = item.limit === undefined ? file.document : withBig(file.document, item.limit);
    const parsed = parseDocumentJson(JSON.stringify(source));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const before = written(store);
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: item.operations.map(operation) });
    if (item.error) {
      expect(result.ok, "refused").toBe(false);
      if (!result.ok) {
        expect(result.error.code, result.error.message).toBe(CODES[item.error]);
        if (item.error === "TOO_LARGE") expect(result.error.details).toMatchObject({ detach: "too-large", limit: 10000 });
      }
      expect(written(store)).toEqual(before);
      return;
    }
    expect(result.ok ? "" : result.error.message).toBe("");
    const nodes: Wire[] = written(store).manifest.pages[0].nodes;
    for (const [id, fields] of Object.entries(item.expect ?? {})) {
      const node = nodes.find((found) => found.id === id)!;
      expect(node, id).toBeDefined();
      for (const [field, value] of Object.entries(fields)) expect(node[field] ?? null, `${id}.${field}`).toEqual(value);
    }
    for (const [id, count] of Object.entries(item.layers ?? {})) expect(under(nodes, id).length, `layers of ${id}`).toBe(count);
    for (const [id, count] of Object.entries(item.instances ?? {})) expect(under(nodes, id).filter((node) => node.kind === "instance").length, `instances under ${id}`).toBe(count);
    expect(store.undo().ok).toBe(true);
    expect(written(store), "one undo brings the links back").toEqual(before);
  });
});

// The native core does not have `UpdateComponent {nodes}`, so this follows in TypeScript only.
describe("a component that changes its size", () => {
  it("resizes only the sides that follow it", () => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const store = new DocumentStore({ document: parsed.value });
    const card = store.getDocument().components.find((component) => component.id.value === "card")!;
    const nodes = card.nodes.map((node) => (node.id.value === "card-root" ? { ...node, geometry: { ...node.geometry, width: 400, height: 180 }, size_mode: ["hug", "fixed"] as typeof node.size_mode } : node));
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateComponent", id: card.id, patch: { nodes: [...nodes] } }] });
    expect(result.ok ? "" : result.error.message).toBe("");
    const page = store.getDocument().manifest.pages[0]!.nodes;
    const seen = (id: string) => {
      const node = page.find((item) => item.id.value === id)!;
      return [node.geometry.width, node.geometry.height, node.size_mode[0]];
    };
    expect(seen("plain")).toEqual([400, 180, "hug"]);
    expect(seen("own")).toEqual([250, 180, "fixed"]);
  });
});

// The native core has no clipboard.
describe("copying to another project", () => {
  // The nested instance in "card" gets a width of its own.
  const source = (): Document => {
    const wire = structuredClone(file.document);
    wire.components.find((component: Wire) => component.id === "card").nodes.find((node: Wire) => node.id === "card-chip").own_size = [true, false];
    const parsed = parseDocumentJson(JSON.stringify(wire));
    if (!parsed.ok) throw parsed.error;
    return parsed.value;
  };
  const other = (components: Document["components"]): Document => {
    const document = source();
    return { ...document, component_sets: [], manifest: { ...document.manifest, document_id: parseId("elsewhere"), pages: [{ id: parseId("there"), name: "There", nodes: [], ordered_root_ids: [] }] }, components };
  };
  const paste = (target: Document, ids: string[]) => {
    let next = 0;
    return planClipboardPaste({ document: target, pageId: "there", payload: serializeClipboard(source(), "page", ids), idFactory: () => parseId(`pasted-${(next += 1)}`) });
  };

  const card = () => source().components.find((component) => component.id.value === "card")!;

  it("keeps the own size of an instance, also of one inside a component", () => {
    const target = other([]);
    const planned = paste(target, ["own"]);
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document: target });
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
    expect(result.ok ? "" : result.error.message).toBe("");
    const document = store.getDocument();
    expect(document.manifest.pages[0]!.nodes.find((node) => node.id.value === planned.id_map.own)?.own_size).toEqual([true, false]);
    const carried = document.components.find((component) => component.name === card().name)!;
    expect(carried.nodes.flatMap((node) => (node.own_size ? [node.own_size] : []))).toEqual([[true, false]]);
  });

  it("asks when the other project's component differs only in an own size", () => {
    const without = source().components.map((component) => ({ ...component, nodes: component.nodes.map(({ own_size: _, ...node }) => node as Node) }));
    expect(paste(other(without), ["own"])).toMatchObject({ ok: false, code: "COMPONENT_CONFLICT" });
  });
});
