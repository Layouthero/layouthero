// V5-F05 (0.3.2): the commands for modes. Changing which mode is the default, or removing one, must leave what
// every remaining mode shows as it was.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, resolveToken, type Document, type Node, type Operation, type Token } from "./index";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const number = (id: string, value: number, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name: id, kind: { kind: "number" }, value, alias: null, collection: parseId("brand"), ...extra });

const document = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0",
    pages: [{ id: parseId("page"), name: "Page 1", nodes: [node("north", { modes: { brand: "a" } }), node("south", { modes: { brand: "b" } })], ordered_root_ids: [parseId("north"), parseId("south")] }],
    active_branch: null, revision: 1,
  },
  tokens: [
    // Own theme values, a full value in one mode, only the dark one in another.
    number("size", 1, { modes: { dark: 2 }, mode_values: { b: { value: 10 }, c: { modes: { dark: 30 } } } }),
    number("plain", 5),
    number("linked", 0, { alias: parseId("plain"), mode_values: { c: { alias: "size" } } }),
  ],
  components: [],
  token_collections: [{ id: parseId("brand"), name: "Brand", modes: [{ id: "a", name: "North" }, { id: "b", name: "South" }, { id: "c", name: "East" }] }],
});

const store = () => new DocumentStore({ document: document() });
const apply = (target: DocumentStore, ...operations: Operation[]) => target.applyBatch({ expected_revision: target.getRevision(), operations });

/** What every token gives in every mode and theme. */
function looks(doc: Document): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const mode of doc.token_collections?.[0]?.modes ?? []) {
    for (const theme of ["light", "dark"] as const) {
      for (const token of doc.tokens) {
        const resolved = resolveToken(doc.tokens, token.id, theme, { brand: mode.id });
        out[`${mode.id} ${theme} ${token.name}`] = resolved.ok ? resolved.value.typed : resolved.error.message;
      }
    }
  }
  return out;
}
const without = (mode: string, all: Record<string, unknown>) => Object.fromEntries(Object.entries(all).filter(([key]) => !key.startsWith(`${mode} `)));
const collection = (patch: Record<string, unknown>, detach?: boolean): Operation =>
  ({ kind: "UpdateTokenCollection", id: parseId("brand"), patch, ...(detach ? { detach } : {}) }) as Operation;
const modes = (...ids: string[]) => ids.map((id) => ({ id, name: { a: "North", b: "South", c: "East", d: "West" }[id]! }));

describe("changing the modes of a collection", () => {
  it.each(["b", "c"])("keeps what every mode shows when '%s' becomes the default, and back", (next) => {
    const target = store();
    const before = looks(target.getDocument());
    const made = apply(target, collection({ default_mode: next }));
    expect(made.ok ? "" : made.error.message).toBe("");
    expect(looks(target.getDocument())).toEqual(before);
    expect(apply(target, collection({ default_mode: "a" })).ok).toBe(true);
    expect(looks(target.getDocument())).toEqual(before);
  });

  it("does not change the default by moving the modes", () => {
    const target = store();
    const before = looks(target.getDocument());
    expect(apply(target, collection({ modes: modes("c", "a", "b") })).ok).toBe(true);
    expect(target.getDocument().token_collections![0]!.default_mode).toBe("a");
    expect(looks(target.getDocument())).toEqual(before);
  });

  it("adds a mode that shows what the default does", () => {
    const target = store();
    expect(apply(target, collection({ modes: modes("a", "b", "c", "d") })).ok).toBe(true);
    const after = looks(target.getDocument());
    expect(after["d dark size"]).toEqual({ kind: "number", value: 2 });
    expect(after["d dark size"]).toEqual(after["a dark size"]);
  });

  it("refuses to remove a mode that layers name, and says which", () => {
    const target = store();
    const refused = apply(target, collection({ modes: modes("a", "c") }));
    expect(refused.ok ? "applied" : [refused.error.code, refused.error.message, (refused.error.details as { node_ids: string[] }).node_ids]).toEqual(["MODE_IN_USE", expect.stringContaining("south"), ["south"]]);
  });

  it("removes it when told to; the layers that named it follow the default, the other modes stay", () => {
    const target = store();
    const before = looks(target.getDocument());
    const made = apply(target, collection({ modes: modes("a", "c") }, true));
    expect(made.ok ? "" : made.error.message).toBe("");
    const doc = target.getDocument();
    expect(doc.manifest.pages[0]!.nodes[1]!.modes).toBeUndefined();
    expect(looks(doc)).toEqual(without("b", before));
  });

  it("can remove the default mode; the others stay as they were", () => {
    const target = store();
    const before = looks(target.getDocument());
    const made = apply(target, collection({ modes: modes("b", "c") }, true));
    expect(made.ok ? "" : made.error.message).toBe("");
    expect(looks(target.getDocument())).toEqual(without("a", before));
  });

  it("takes all modes away only when no layer names one, and undo brings them back", () => {
    const target = store();
    expect(apply(target, collection({ modes: null })).ok).toBe(false);
    expect(apply(target, collection({ modes: null }, true)).ok).toBe(true);
    expect(target.getDocument().tokens.some((token) => token.mode_values)).toBe(false);
    expect(target.getDocument().token_collections![0]).toEqual({ id: parseId("brand"), name: "Brand" });
    expect(target.undo().ok).toBe(true);
    expect(looks(target.getDocument())).toEqual(looks(document()));
  });

  it("deletes a collection with modes the same way", () => {
    const target = store();
    const refused = apply(target, { kind: "DeleteTokenCollection", id: parseId("brand") });
    expect(refused.ok ? "applied" : refused.error.code).toBe("MODE_IN_USE");
    expect(apply(target, { kind: "DeleteTokenCollection", id: parseId("brand"), detach: true } as Operation).ok).toBe(true);
    const doc = target.getDocument();
    expect([doc.token_collections, doc.tokens.some((token) => token.mode_values), doc.manifest.pages[0]!.nodes.some((item) => item.modes)]).toEqual([undefined, false, false]);
  });
});

describe("naming modes and giving values", () => {
  it("sets and clears the modes of a layer and of a page", () => {
    const target = store();
    expect(apply(target, { kind: "UpdateNode", id: parseId("north"), patch: { modes: { brand: "c" } } }, { kind: "SetPageModes", id: parseId("page"), modes: { brand: "b" } } as Operation).ok).toBe(true);
    expect([target.getDocument().manifest.pages[0]!.nodes[0]!.modes, target.getDocument().manifest.pages[0]!.modes]).toEqual([{ brand: "c" }, { brand: "b" }]);
    expect(apply(target, { kind: "UpdateNode", id: parseId("north"), patch: { modes: null } }, { kind: "SetPageModes", id: parseId("page"), modes: null } as Operation).ok).toBe(true);
    expect(["modes" in target.getDocument().manifest.pages[0]!.nodes[0]!, "modes" in target.getDocument().manifest.pages[0]!]).toEqual([false, false]);
    const refused = apply(target, { kind: "UpdateNode", id: parseId("north"), patch: { modes: { brand: "z" } } });
    expect(refused.ok ? "applied" : refused.error.message).toContain("no mode 'z'");
  });

  it("gives a token its values of the other modes", () => {
    const target = store();
    expect(apply(target, { kind: "UpdateToken", id: parseId("plain"), patch: { mode_values: { b: { value: 7 } } } }).ok).toBe(true);
    expect(target.getDocument().tokens[1]!.mode_values).toEqual({ b: { value: 7 } });
    expect(apply(target, { kind: "UpdateToken", id: parseId("plain"), patch: { mode_values: {} } }).ok).toBe(true);
    expect("mode_values" in target.getDocument().tokens[1]!).toBe(false);
  });

  it("takes a token to another collection with the values of the modes of the same name, and drops none unasked", () => {
    const target = store();
    expect(apply(target, { kind: "CreateTokenCollection", collection: { id: parseId("other"), name: "Other", modes: [{ id: "x", name: "North" }, { id: "y", name: "South" }] } }).ok).toBe(true);
    const move = (id: string, extra: Record<string, unknown> = {}): Operation => ({ kind: "UpdateToken", id: parseId(id), patch: { collection: parseId("other"), ...extra } });
    const refused = apply(target, move("size"));
    expect(refused.ok ? "applied" : refused.error.message).toContain("East");
    expect(apply(target, move("size", { mode_values: { y: { value: 10 } } })).ok).toBe(true);
    expect(apply(target, { kind: "UpdateToken", id: parseId("plain"), patch: { mode_values: { b: { value: 7 } } } }, move("plain")).ok).toBe(true);
    expect(target.getDocument().tokens[1]!.mode_values).toEqual({ y: { value: 7 } });
  });

  it("does not delete a token that a mode refers to", () => {
    const target = store();
    const refused = apply(target, { kind: "UpdateToken", id: parseId("linked"), patch: { alias: null } }, { kind: "DeleteToken", id: parseId("size") });
    expect(refused.ok ? "applied" : [refused.error.code, refused.error.message]).toEqual(["TOKEN_IN_USE", expect.stringContaining("linked")]);
  });
});
