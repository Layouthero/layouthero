import { describe, expect, it } from "vitest";
import { DocumentStore, createPrototypeLinkBatch, parseId, type Document, type Node } from "@layouthero/core";
import cases from "./cases.json";
import { cardDocument } from "./cases.fixture.ts";
import { codeOfFrame, type FrameCode } from "./generate.ts";
import { readChanges, type CodeText } from "./changes.ts";
import { clashes, keeping, planEdit } from "./operations.ts";
import { withHandDetach } from "../handDetach.ts";
import { withOwnSize } from "../ownSizeByHand.ts";

interface Case {
  name: string;
  edits: { part: "html" | "css"; rule?: string; find: string; replace: string }[];
  operations: unknown[];
  findings: { code: string; line?: number }[];
  removed?: string[];
  detached?: string[];
}

function codeOf(document: Document): FrameCode {
  const made = codeOfFrame(document, "card");
  if (!made.ok) throw new Error(made.reason);
  return made.code;
}

/** `text` with one place changed, inside the rule of `rule` when one is named. */
function edit(text: CodeText, { part, rule, find, replace }: Case["edits"][number]): CodeText {
  const source = text[part];
  const from = rule === undefined ? 0 : source.indexOf(`${rule} {`);
  const to = rule === undefined ? source.length : source.indexOf("}", from);
  expect(from, `${rule} stands in the ${part}`).toBeGreaterThanOrEqual(0);
  const piece = source.slice(from, to);
  expect(piece.split(find).length, `“${find}” stands once in ${rule ?? part}:\n${piece}`).toBe(2);
  return { ...text, [part]: source.slice(0, from) + piece.replace(find, () => replace) + source.slice(to) };
}

/** A new layer has an id of its own every time. */
const stable = (value: unknown): unknown => JSON.parse(JSON.stringify(value).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "new"));

describe("E075: what an edit of the code becomes", () => {
  it.each(cases as Case[])("$name", (item) => {
    const document = cardDocument();
    const code = codeOf(document);
    const edited = item.edits.reduce(edit, { html: code.html, css: code.css });
    const plan = planEdit(document, code, readChanges(code, edited));
    expect(stable(plan.operations)).toEqual(item.operations);
    expect(plan.findings.map(({ code: found, line }, index) => ({ code: found, ...(item.findings[index]?.line === undefined ? {} : { line }) }))).toEqual(item.findings);
    expect(plan.removed.map((entry) => entry.name)).toEqual(item.removed ?? []);
    expect(plan.detached.map((entry) => entry.name)).toEqual(item.detached ?? []);
    // Every operation the plan gives is one the store takes, as the canvas hands it over.
    if (plan.operations.length > 0) {
      const store = new DocumentStore({ document: cardDocument() });
      const batch = withHandDetach(store.getDocument(), { expected_revision: store.getDocument().manifest.revision, operations: plan.operations }).batch;
      expect(store.applyBatch(withOwnSize(store.getDocument(), batch))).toMatchObject({ ok: true });
    }
  });

  const nodeOf = (document: Document, id: string): Node => document.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;

  it("keeps the layers the text does not hold where they are when the others change places", () => {
    const document = cardDocument();
    const code = codeOf(document);
    expect(code.html).not.toContain("secret");
    expect(code.css).not.toContain("secret");
    const lines = code.html.split("\n");
    const title = lines.findIndex((line) => line.includes("lh-id-title "));
    const chip = lines.findIndex((line) => line.includes("lh-id-chip "));
    [lines[title], lines[chip]] = [lines[chip]!, lines[title]!];
    const plan = planEdit(document, code, readChanges(code, { html: lines.join("\n"), css: code.css }));
    expect(plan.findings).toEqual([]);
    expect(nodeOf(plan.document, "card").children.map((child) => child.value)).toEqual(["chip", "rich", "title", "seal", "secret", "row", "send", "free", "boxed"]);
  });

  it("changes only what differs from the text it was opened with, and says where both changed one value", () => {
    const document = cardDocument();
    const code = codeOf(document);
    const mine = [{ part: "css" as const, rule: ".lh-card", find: "gap: 8px", replace: "gap: 12px" }, { part: "html" as const, find: "Hello world", replace: "Hello you" }].reduce(edit, { html: code.html, css: code.css });
    // Meanwhile an agent sets the gap too, and the colour of the title.
    const store = new DocumentStore({ document });
    const card = nodeOf(document, "card");
    const applied = store.applyBatch({
      expected_revision: document.manifest.revision,
      operations: [
        { kind: "UpdateNode", id: card.id, patch: { layout: { ...card.layout, gap: 20 } as Node["layout"] } },
        { kind: "UpdateNode", id: nodeOf(document, "title").id, patch: { paint: { kind: "solid", r: 0, g: 90, b: 0, a: 255 } } },
      ],
    });
    expect(applied.ok).toBe(true);
    const now = store.getDocument();
    const current = codeOf(now);
    const changes = readChanges(code, mine);
    const theirs = readChanges(code, { html: current.html, css: current.css });
    expect(clashes(changes.changes, theirs.changes).map((clash) => [clash.mine.key, "property" in clash.mine ? clash.mine.property : "text", clash.mine.to, clash.theirs.to])).toEqual([
      ["card", "row-gap", "12px", "20px"],
      ["card", "column-gap", "12px", "20px"],
    ]);
    const plan = planEdit(now, current, changes);
    expect(nodeOf(plan.document, "title")).toMatchObject({ paint: { g: 90 }, text: { characters: "Hello you" } });
    expect(nodeOf(plan.document, "card").layout).toMatchObject({ gap: 12 });
    // Keeping theirs for the clashing value leaves their gap, and the rest of the edit still goes in.
    const kept = planEdit(now, current, { ...changes, changes: keeping(changes.changes, clashes(changes.changes, theirs.changes)) });
    expect(nodeOf(kept.document, "card").layout).toMatchObject({ gap: 20 });
    expect(nodeOf(kept.document, "title").text?.characters).toBe("Hello you");
  });

  it("says that a layer it edits is gone, and applies the rest", () => {
    const document = cardDocument();
    const code = codeOf(document);
    const mine = [{ part: "css" as const, rule: ".lh-chip", find: "width: 64px", replace: "width: 90px" }, { part: "css" as const, rule: ".lh-card", find: "gap: 8px", replace: "gap: 12px" }].reduce(edit, { html: code.html, css: code.css });
    const store = new DocumentStore({ document });
    expect(store.applyBatch({ expected_revision: document.manifest.revision, operations: [{ kind: "DeleteNode", id: parseId("chip") }] }).ok).toBe(true);
    const plan = planEdit(store.getDocument(), codeOf(store.getDocument()), readChanges(code, mine));
    expect(plan.findings.map((item) => [item.code, item.layer])).toEqual([["layer_gone", "chip"]]);
    expect(plan.operations.map((operation) => operation.kind)).toEqual(["UpdateNode"]);
  });

  it("lists the prototype links that will lead nowhere", () => {
    const store = new DocumentStore({ document: cardDocument() });
    const batch = createPrototypeLinkBatch(store.getDocument(), parseId("page-1"), { id: parseId("link"), sourceNodeId: parseId("chip"), trigger: "click", targetFrameId: parseId("row") });
    expect(store.applyBatch(batch)).toMatchObject({ ok: true });
    const document = store.getDocument();
    const code = codeOf(document);
    const row = code.html.slice(code.html.indexOf('  <div class="lh-node lh-kind-frame lh-id-row '), code.html.indexOf("  <!-- component"));
    const plan = planEdit(document, code, readChanges(code, { html: code.html.replace(row, ""), css: code.css }));
    expect(plan.removed.map((item) => item.name)).toEqual(["row"]);
    expect(plan.links).toEqual([{ from: "chip", to: "row" }]);
  });
});
