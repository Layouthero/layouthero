// `components.width-variant.1` in proposals: what Review shows, what a merge keeps and what counts as stale.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, fromJson, parseId, type Document, type Operation } from "@layouthero/core";
import { computeProposalDiff } from "./diff";
import { ExplorationBoard, staleOverlaps } from "./exploration";

const cases = JSON.parse(readFileSync(new URL("../../core/src/__fixtures__/width-variant-cases.json", import.meta.url), "utf8")) as { drawn: { document: unknown }[] };
const load = (): Document => fromJson(JSON.stringify(cases.drawn[0]!.document));
const follow = (axis: string | null): Operation => ({ kind: "UpdateComponentSet", id: parseId("buttons"), patch: { width_axis: axis } });

function apply(document: Document, ...operations: Operation[]): Document {
  const store = new DocumentStore({ document });
  for (const operation of operations) {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(result.error.message);
  }
  return store.getDocument();
}
const off = () => apply(load(), follow(null));

describe("a proposal and a set that follows the width", () => {
  it("shows the set and the frames it redraws when only the axis changes", () => {
    const base = off();
    const diff = computeProposalDiff(base, apply(base, follow("Size")));
    expect(diff.modified_ids.map((item) => item.value)).toEqual(["buttons"]);
    expect(diff.affected_instance_ids?.map((item) => item.value)).toEqual(expect.arrayContaining(["plain", "nested", "inside", "wide"]));
    expect(diff.affected_frame_ids.map((item) => item.value)).toEqual(["frame"]);
  });

  it("merges the axis of one direction with the edit of another", async () => {
    const start = off();
    const board = new ExplorationBoard(start);
    for (const [id, operation] of [["a", follow("Size")], ["b", { kind: "UpdateNode", id: parseId("plain"), patch: { name: "Main" } } as Operation]] as const) {
      const made = await board.createBranch({ id, name: id, rationale: "r", tradeoffs: "t", operations: [operation] });
      if (!made.ok) throw new Error(made.error.message);
      board.approveBranch(id);
    }
    const store = new DocumentStore({ document: start });
    const merged = await board.mergeSelected(store, [{ branch_id: "a" }, { branch_id: "b" }], store.getRevision(), "owner-1");
    expect(merged.ok ? "" : JSON.stringify(merged.error)).toBe("");
    expect(store.getDocument().component_sets![0]!.width_axis).toBe("Size");
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "plain")!.name).toBe("Main");
  });

  it("is stale when the axis was changed meanwhile", () => {
    const current = off();
    const shown = staleOverlaps(load(), current, [follow("Size")]).map((item) => [item.target_id, item.field]);
    expect(shown).toEqual([["buttons", "members"]]);
  });
});
