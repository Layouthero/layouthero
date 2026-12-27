// V5-F10: proposals that change a set of variants.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, type Component, type Document, type Node, type Operation } from "@layouthero/core";
import { ExplorationBoard, staleOverlaps } from "./exploration";

const id = parseId;
const node = (name: string): Node =>
  ({
    id: id(name), kind: "frame", name, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  }) as Node;

const component = (name: string): Component => ({ id: id(name), name, root_node_id: id(`${name}-root`), nodes: [node(`${name}-root`)], overrides_whitelist: [] });

const variants = (list: Array<[string, string]>) => list.map(([name, size]) => ({ component_id: id(name), values: [size] }));

function apply(document: Document, ...operations: Operation[]): Document {
  const store = new DocumentStore({ document });
  for (const operation of operations) {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(result.error.message);
  }
  return store.getDocument();
}

/** A set "Button" of a small and a large variant, and a component that is not in it. */
function base(): Document {
  const iso = "2026-12-21T10:00:00.000Z";
  const empty: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("proj"), title: "t",
      created_at: iso, updated_at: iso, active_branch: null, revision: 1,
      pages: [{ id: id("page"), name: "P", nodes: [], ordered_root_ids: [] }],
    },
    tokens: [],
    components: [],
  };
  return apply(
    empty,
    { kind: "CreateComponent", component: component("small") },
    { kind: "CreateComponent", component: component("large") },
    { kind: "CreateComponent", component: component("medium") },
    {
      kind: "CreateComponentSet",
      set: { id: id("set"), name: "Button", axes: [{ name: "Size", values: ["s", "l"] }], members: variants([["small", "s"], ["large", "l"]]) },
    },
  );
}

const change = (patch: Extract<Operation, { kind: "UpdateComponentSet" }>["patch"]): Operation => ({ kind: "UpdateComponentSet", id: id("set"), patch });
const addMedium = {
  axes: [{ name: "Size", values: ["s", "l", "m"] }],
  members: variants([["small", "s"], ["large", "l"], ["medium", "m"]]),
};

describe("a stale proposal and a set of variants", () => {
  const shown = (current: Document, operations: Operation[]) => staleOverlaps(base(), current, operations).map((item) => [item.target_id, item.field]);

  it("says that the variants were changed by both", () => {
    const mine = apply(base(), change(addMedium));
    expect(shown(mine, [change({ members: variants([["large", "l"], ["small", "s"]]) })])).toEqual([["set", "members"]]);
  });

  it("says that the name was changed by both", () => {
    const mine = apply(base(), change({ name: "Mine" }));
    expect(shown(mine, [change({ name: "Theirs" })])).toEqual([["set", "name"]]);
  });
});

describe("an exploration that changes a set of variants", () => {
  /** Takes the whole of one direction over, as Explore does. */
  async function apply1(operation: Operation): Promise<{ changes: string[]; set: unknown }> {
    const start = base();
    const board = new ExplorationBoard(start);
    const made = await board.createBranch({ id: "a", name: "A", rationale: "r", tradeoffs: "t", operations: [operation] });
    if (!made.ok) throw new Error(made.error.message);
    board.approveBranch("a");
    const store = new DocumentStore({ document: start });
    const merged = await board.mergeSelected(store, [{ branch_id: "a" }], store.getRevision(), "owner-1");
    if (!merged.ok) throw new Error(JSON.stringify(merged.error));
    const set = store.getDocument().component_sets![0]!;
    return { changes: board.listBranchChanges("a").map((item) => item.field), set: set.members.map((member) => member.values[0]) };
  }

  it("applies a new variant whose list comes before its value", async () => {
    const reversed = { members: addMedium.members, axes: addMedium.axes };
    expect(await apply1(change(reversed))).toEqual({ changes: ["members"], set: ["s", "l", "m"] });
  });

  it("applies the removal of a variant and its value", async () => {
    const removal = { axes: [{ name: "Size", values: ["s"] }], members: variants([["small", "s"]]) };
    expect(await apply1(change(removal))).toEqual({ changes: ["members"], set: ["s"] });
  });

  it("offers the name apart from the variants", async () => {
    expect((await apply1(change({ name: "Buttons", ...addMedium }))).changes).toEqual(["name", "members"]);
  });
});
