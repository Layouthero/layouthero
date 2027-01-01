import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/v41-structure/structure.json";
import { DocumentStore, linkProblems, parseDocumentJson, parseId, type Operation } from "./index";

function store(): DocumentStore {
  const parsed = parseDocumentJson(JSON.stringify(cases));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return new DocumentStore({ document: parsed.value });
}

function run(s: DocumentStore, operations: Operation[]) {
  return s.applyBatch(
    { expected_revision: s.current.manifest.revision, operations },
    { id: "me", kind: "owner", scopes: ["write", "undo_redo"] },
  );
}

describe("links in the problems list", () => {
  it("lists a broken layer link with a fix that takes it away", () => {
    const s = store();
    expect(run(s, [{ kind: "UpdateNode", id: parseId("heading"), patch: { link: { to: "node:find" } } }]).ok).toBe(true);
    expect(run(s, [{ kind: "DeleteNode", id: parseId("find") }]).ok).toBe(true);
    const problems = linkProblems(s.current);
    expect(problems).toContainEqual(expect.objectContaining({ kind: "broken", node_id: "heading", target: "node:find" }));
    const fix = problems.find((p) => p.kind === "broken" && p.node_id === "heading")!.fix!;
    expect(run(s, [fix]).ok).toBe(true);
    expect(linkProblems(s.current)).toEqual([]);
  });

  it("lists a broken run link and the fix keeps the run style", () => {
    const s = store();
    const heading = s.current.manifest.pages[0]!.nodes.find((n) => n.id.value === "heading")!;
    expect(run(s, [{
      kind: "SetTextRuns", id: parseId("heading"),
      runs: [{ start: 0, end: 2, link: "node:quote", font_weight: 700 }],
    }]).ok).toBe(true);
    void heading;
    expect(run(s, [{ kind: "DeleteNode", id: parseId("quote") }]).ok).toBe(true);
    const problem = linkProblems(s.current).find((p) => p.kind === "broken" && p.node_id === "heading")!;
    expect(problem).toMatchObject({ start: 0, end: 2 });
    expect(run(s, [problem.fix!]).ok).toBe(true);
    const after = s.current.manifest.pages[0]!.nodes.find((n) => n.id.value === "heading")!;
    expect(after.text!.runs).toEqual([{ start: 0, end: 2, font_weight: 700 }]);
  });

  it("lists a nested link from a move and the fix takes the inner link away", () => {
    const s = store();
    expect(run(s, [{ kind: "UpdateNode", id: parseId("top"), patch: { link: { to: "https://example.com" } } }]).ok).toBe(true);
    expect(run(s, [{ kind: "UpdateNode", id: parseId("heading"), patch: { link: { to: "https://example.com" } } }]).ok).toBe(true);
    expect(run(s, [{ kind: "MoveNode", id: parseId("heading"), parent_id: parseId("top") }]).ok).toBe(true);
    const problem = linkProblems(s.current).find((p) => p.kind === "nested")!;
    expect(problem).toMatchObject({ outer: "top", node_id: "heading" });
    expect(run(s, [problem.fix!]).ok).toBe(true);
    expect(linkProblems(s.current)).toEqual([]);
  });
});
