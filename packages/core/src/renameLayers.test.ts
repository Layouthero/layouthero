// V5-F11: renaming many layers (A175). Names only; the words of texts have their own find and replace.
import { describe, expect, it, vi } from "vitest";
import { apply, layer, mixedDocument } from "./renameLayers.fixture";
import { DocumentStore, MAX_RENAME_PATTERN, RenameGaveUp, parseId, planRenames, renameIssue, renameRule, type Document, type RenameRule } from "./index";

/** `Card 1`, `card 2` in a frame, a locked one, a hidden one, one on the second page. */
function cards(): Document {
  const named = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ ...layer(id, extra as never), name });
  return apply(mixedDocument(),
    { kind: "CreateNode", page_id: parseId("page-2"), node: named("list", "list", { kind: "frame" }) },
    { kind: "CreateNode", page_id: parseId("page-2"), node: named("c1", "Card 1", { parent_id: parseId("list") }) },
    { kind: "CreateNode", page_id: parseId("page-2"), node: named("c2", "card 2", { parent_id: parseId("list") }) },
    { kind: "CreateNode", page_id: parseId("page-2"), node: named("c3", "Card 3", { parent_id: parseId("list"), locked: true }) },
    { kind: "CreateNode", page_id: parseId("page-2"), node: named("c4", "Card 4", { parent_id: parseId("list"), visible: false }) },
  );
}

const run = (rule: RenameRule, ids: string[] | null = null, document = cards()) =>
  planRenames(document, { pages: [{ pageId: "page-2", ids }], name: renameRule(rule) });
const rows = (plan: ReturnType<typeof run>) => plan.entries.map((entry) => [entry.before, entry.after, entry.left]);

describe("planRenames", () => {
  it("shows every new name before it is done, and what stays as it is", () => {
    const plan = run({ kind: "replace", find: "Card", replace: "Tile", matchCase: false });
    expect(rows(plan)).toEqual([["Card 1", "Tile 1", null], ["card 2", "Tile 2", null], ["Card 3", "Tile 3", "locked"], ["Card 4", "Tile 4", "hidden"]]);
    expect([plan.changed, plan.left]).toEqual([2, 2]);
    expect(rows(run({ kind: "replace", find: "Card", replace: "Tile", matchCase: true }))).toHaveLength(3);
  });

  it("renames 5,000 layers in one step", () => {
    const document = structuredClone(mixedDocument());
    const page = document.manifest.pages[0]!;
    for (let i = 0; i < 5000; i += 1) {
      const name = `many-${i}`;
      page.nodes.push({ ...page.nodes.find((node) => node.name === "plain")!, id: parseId(name), name });
      page.ordered_root_ids.push(parseId(name));
    }
    const store = new DocumentStore({ document });
    const start = performance.now();
    const plan = planRenames(document, { pages: [{ pageId: page.id.value, ids: null }], name: renameRule({ kind: "replace", find: "many-(\\d+)", replace: "row $1", regex: true }) });
    const planned = performance.now() - start;
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations })).toMatchObject({ ok: true });
    const applied = performance.now() - start - planned;
    store.undo();
    console.log(`renaming 5,000 layers: plan ${Math.round(planned)} ms, apply ${Math.round(applied)} ms`);
    expect(plan.changed).toBe(5000);
    expect(planned + applied).toBeLessThan(5000);
  });

  it("applies as one undo step", () => {
    const document = cards();
    const store = new DocumentStore({ document });
    const plan = run({ kind: "replace", find: "card", replace: "Tile" }, null, document);
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations })).toMatchObject({ ok: true });
    const names = () => store.getDocument().manifest.pages[1]!.nodes.map((node) => node.name);
    expect(names()).toEqual(["list", "Tile 1", "Tile 2", "Card 3", "Card 4"]);
    store.undo();
    expect(names()).toEqual(["list", "Card 1", "card 2", "Card 3", "Card 4"]);
  });

  it("takes a regular expression with its groups; without it every sign is plain", () => {
    expect(rows(run({ kind: "replace", find: "(card) (\\d)", replace: "$2 $1", regex: true }))[0]).toEqual(["Card 1", "1 Card", null]);
    expect(run({ kind: "replace", find: "(card)", replace: "x" }).entries).toEqual([]);
    expect(rows(run({ kind: "replace", find: "d 1", replace: "$& $1" }))[0]).toEqual(["Card 1", "Car$& $1", null]);
  });

  it("changes letter case, also of Polish letters", () => {
    expect(rows(run({ kind: "case", to: "upper" }, ["c2"]))).toEqual([["card 2", "CARD 2", null]]);
    expect(renameRule({ kind: "case", to: "lower" })("ŁÓDŹ Karta", 0)).toBe("łódź karta");
    expect(renameRule({ kind: "case", to: "title" })("żółta KARTA/mobile-wide 2x", 0)).toBe("Żółta Karta/Mobile-Wide 2x");
    expect(renameRule({ kind: "case", to: "title" })("user's card", 0)).toBe("User's Card");
  });

  it("numbers the chosen layers in the order of the layer tree, not counting what is left", () => {
    const plan = run({ kind: "number", pattern: "Item-{n} ({name})", start: 5, padding: 2 }, ["c4", "c2", "c3", "c1"]);
    expect(rows(plan)).toEqual([
      ["Card 1", "Item-05 (Card 1)", null], ["card 2", "Item-06 (card 2)", null],
      ["Card 3", "Item-07 (Card 3)", "locked"], ["Card 4", "Item-07 (Card 4)", "hidden"],
    ]);
  });

  it("leaves a layer whose new name would be empty", () => {
    expect(rows(run({ kind: "replace", find: "list", replace: " " }))).toEqual([["list", " ", "empty"]]);
  });

  it("does not read or name what was told not to be read", () => {
    const plan = planRenames(cards(), { pages: [{ pageId: "page-2", ids: null }], name: renameRule({ kind: "case", to: "upper" }), excluded: new Set(["c1"]) });
    expect(plan.withheld).toBe(1);
    expect(JSON.stringify([plan.entries, plan.operations])).not.toContain("c1\"");
  });

  it("does not replace a match of nothing, and says which names that leaves as they are", () => {
    // `x*` also matches the nothing between every two letters.
    const plan = run({ kind: "replace", find: "x*", replace: "-", regex: true }, ["c1"]);
    expect(rows(plan)).toEqual([["Card 1", "Card 1", "empty_match"]]);
    expect([plan.changed, plan.left, plan.operations]).toEqual([0, 1, []]);
    // What it matches besides is replaced, and only that.
    expect(renameRule({ kind: "replace", find: "x*", replace: "-", regex: true })("Boxxy x", 0)).toBe("Bo-y -");
    expect(renameRule({ kind: "replace", find: "(x)|(?=y)", replace: "<$1>", regex: true })("axyb", 0)).toBe("a<x>yb");
  });

  it("adds at the start or the end only with ^ and $", () => {
    expect(rows(run({ kind: "replace", find: "^", replace: "New ", regex: true }, ["c1"]))).toEqual([["Card 1", "New Card 1", null]]);
    expect(rows(run({ kind: "replace", find: "$", replace: " old", regex: true }, ["c1"]))).toEqual([["Card 1", "Card 1 old", null]]);
    expect(rows(run({ kind: "replace", find: "(?=C)", replace: "New ", regex: true }, ["c1"]))).toEqual([["Card 1", "Card 1", "empty_match"]]);
  });

  it("leaves a name that would grow too long; one that is long already may still be changed", () => {
    const rule: RenameRule = { kind: "number", pattern: `${"{name}".repeat(32)}{n}` };
    const long = { ...layer("long"), name: "n".repeat(600) };
    const document = apply(cards(), { kind: "CreateNode", page_id: parseId("page-2"), node: long });
    const entries = run(rule, ["c1", "long"], apply(document, { kind: "UpdateNode", id: parseId("c1"), patch: { name: "c".repeat(20) } })).entries;
    expect(entries.map((entry) => entry.left)).toEqual(["too_long", "too_long"]);
    expect(run({ kind: "case", to: "upper" }, ["long"], document).entries[0]).toMatchObject({ after: "N".repeat(600), left: null });
    expect(run({ kind: "number", pattern: "{n} {name}" }, ["c1"]).entries[0]!.left).toBe(null);
  });

  it("numbers only with whole numbers it can count", () => {
    expect(renameIssue({ kind: "number", pattern: "{n}", start: 1e21 })).toBe("bad_number");
  });

  it("does not take an expression the browser gave up on for one that finds nothing", () => {
    const nothing = renameRule({ kind: "replace", find: "(z+)+b", replace: "x", regex: true });
    expect(nothing("Card 1", 0)).toBe("Card 1");
    expect(nothing.matchesOnlyNothing!("Card 1")).toBe(false);
    expect(renameRule({ kind: "replace", find: "(\\w)(\\1)|1$", replace: "[$1]", regex: true })("aab 1", 0)).toBe("[a]b []");
    // Safari's engine answers null when it has worked enough, as if there were no match.
    const exec = vi.spyOn(RegExp.prototype, "exec").mockReturnValue(null);
    const caught = [() => nothing("Card 1", 0), () => nothing.matchesOnlyNothing!("Card 1")].map((step) => {
      try { return step(); } catch (error) { return error instanceof RenameGaveUp; }
    });
    exec.mockRestore();
    expect(caught).toEqual([true, true]);
  });

  it("says why a pattern cannot be used", () => {
    expect(renameIssue({ kind: "replace", find: "", replace: "x" })).toBe("empty");
    expect(renameIssue({ kind: "replace", find: "a".repeat(MAX_RENAME_PATTERN + 1), replace: "x" })).toBe("too_long");
    expect(renameIssue({ kind: "replace", find: "(", replace: "x", regex: true })).toBe("bad_pattern");
    expect(renameIssue({ kind: "replace", find: "(", replace: "x" })).toBe(null);
    expect(renameIssue({ kind: "number", pattern: "Card", start: 1, padding: 2 })).toBe("no_number");
    expect(() => renameRule({ kind: "replace", find: "(", replace: "x", regex: true })).toThrow();
  });
});
