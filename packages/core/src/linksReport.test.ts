import { describe, expect, it } from "vitest";
import shared from "./__fixtures__/links-batch-cases.json";
import {
  brokenLinks, DocumentStore, linkProblems, linksTo, parseDocumentJson,
  type BrokenLink, type Document, type LinkProblem,
} from "./index";

function loaded(change: (raw: typeof shared.document) => void = () => {}): Document {
  const raw = structuredClone(shared.document);
  change(raw);
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

const BROKEN = shared.broken as BrokenLink[];

/** A text override with a broken run beside a bold one, on the instance. */
const withOverrideRun = (raw: typeof shared.document) => {
  const inst = raw.manifest.pages[0]!.nodes.find((node) => node.id === "inst") as { overrides: Record<string, unknown> };
  inst.overrides["tile-label.text"] = {
    characters: "Label", font_id: "inter-regular-4.0", font_size: 14,
    runs: [{ start: 0, end: 2, link: "page:gone", font_weight: 700 }, { start: 3, end: 5, font_weight: 400 }],
  };
};

/** The run a move put into a linked layer also opens a new tab. */
const withNewTab = (raw: typeof shared.document) => {
  const inner = raw.manifest.pages[0]!.nodes.find((node) => node.id === "inner") as { text: { runs: Record<string, unknown>[] } };
  inner.text.runs[0]!["link_new_tab"] = true;
};

const same = (problem: LinkProblem) =>
  [problem.kind, problem.node_id, problem.component_id, JSON.stringify(problem.variant), problem.key, problem.start, problem.outer].join("|");

describe("broken and nested links wherever they are", () => {
  it("lists broken links of layers, overrides and variants", () => {
    expect(brokenLinks(loaded())).toEqual(expect.arrayContaining(BROKEN));
    expect(brokenLinks(loaded())).toHaveLength(BROKEN.length);
    expect(brokenLinks(loaded(withOverrideRun))).toContainEqual(
      { node_id: "inst", key: "tile-label.text", start: 0, end: 2, target: "page:gone", missing: "page" },
    );
  });

  it("finds the links to a page in overrides, property defaults and variants", () => {
    const document = loaded();
    document.components[0]!.properties = [{ name: "go", type: "text", default: { to: "page:gone" } as unknown as string }];
    expect(linksTo(document, ["gone"])).toEqual(expect.arrayContaining([
      { node_id: "inst", key: "tile-label.link", target: "page:gone" },
      { component_id: "tile", property: "go", target: "page:gone" },
      { component_id: "tile", variant: { size: "l" }, key: "tile-label.link", target: "page:gone" },
    ]));
    // No command writes a property default, so it is listed without a fix.
    const found = linkProblems(document).find((problem) => problem.property === "go")!;
    expect(found).toMatchObject({ kind: "broken", component_id: "tile" });
    expect(found.fix).toBeUndefined();
  });

  it("fixes each problem alone, taking only that link away", () => {
    const document = loaded((raw) => { withOverrideRun(raw); withNewTab(raw); });
    const problems = linkProblems(document);
    const fixable = problems.filter((problem) => problem.fix !== undefined);
    expect(fixable.length).toBe(BROKEN.length + 1 + 2);
    for (const problem of fixable) {
      const store = new DocumentStore({ document });
      const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [problem.fix!] });
      expect(result.ok ? "applied" : result.error.message, same(problem)).toBe("applied");
      expect(linkProblems(store.getDocument()).map(same).sort(), same(problem))
        .toEqual(problems.filter((other) => other !== problem).map(same).sort());
    }
  });

  it("offers no fix for a button in a button", () => {
    const pair = linkProblems(loaded()).find((problem) => problem.outer === "push")!;
    expect(pair).toMatchObject({ kind: "nested", node_id: "push-inner" });
    expect(pair.fix).toBeUndefined();
  });
});
