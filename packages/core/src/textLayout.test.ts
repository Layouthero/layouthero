import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  SUPPORTED_FORMAT_FEATURES,
  parseDocumentJson,
  parseId,
  toJson,
  type Document,
  type Node,
  type TextBody,
} from "./index";
import { BUNDLED_FONT_METRICS, prettyJoint, textParagraphSpacingOf, textVerticalAlignOf, usesTextBlocks } from "./textLayout";
import { fontVerticalMetrics } from "./fontFile";

const BODY = { characters: "a\nb", font_size: 16, font_id: "inter-regular-4.0" };

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: parent ? "text" : "frame", name: id,
    parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as Node;
}

/** A document with one text layer `t` that has `extra` next to the three old keys. */
function documentWith(extra: Record<string, unknown>, characters = BODY.characters): Document {
  const nodes = [node("root", null, ["t"]), node("t", "root", [], { text: { ...BODY, characters, ...extra } as TextBody })];
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const written = (document: Document) => JSON.parse(toJson(document));
const load = (document: Document) => parseDocumentJson(JSON.stringify(written(document)));
const textOf = (document: Document) => document.manifest.pages[0]!.nodes.find((n) => n.id.value === "t")!.text!;
const rawText = (raw: any) => raw.manifest.pages[0].nodes[1].text;

/** The store after a command that gives layer `t` these text keys next to what it has. */
function update(document: Document, text: Record<string, unknown>) {
  const store = new DocumentStore({ document });
  const result = store.applyBatch({
    expected_revision: document.manifest.revision,
    operations: [{ kind: "UpdateNode", id: parseId("t"), patch: { text: { ...textOf(document), ...text } as TextBody } }],
  });
  return { store, ok: result.ok, text: () => textOf(store.getDocument()) };
}

describe("paragraph fields of a text", () => {
  it.each([
    { paragraph_spacing: 12 },
    { paragraph_indent: 24.5 },
    { justify: true },
    { vertical_align: "middle" },
    { vertical_align: "bottom", trim: "cap" },
  ])("keeps %j and declares the feature", (extra) => {
    const out = written(documentWith(extra));
    expect(rawText(out)).toMatchObject(extra);
    expect(out.manifest.required_features).toEqual(["text.paragraph.2"]);
    expect(SUPPORTED_FORMAT_FEATURES).toContain("text.paragraph.2");
    expect(load(documentWith(extra)).ok).toBe(true);
  });

  it.each([
    { paragraph_spacing: 0 },
    { paragraph_indent: 1001 },
    { justify: false },
    { justify: "all" },
    { vertical_align: "top" },
    { trim: true },
    { align: "justify" },
  ])("leaves %j from an older file as it is, without effect and without the feature", (extra) => {
    const out = written(documentWith(extra));
    expect(rawText(out)).toMatchObject(extra);
    expect(out.manifest.required_features).toBeUndefined();
    expect(load(documentWith(extra)).ok).toBe(true);
    expect(usesTextBlocks(rawText(out))).toBe(false);
  });

  it.each([
    { paragraph_spacing: 0 },
    { paragraph_indent: -1 },
    { justify: false },
    { vertical_align: "top" },
    { trim: "both" },
  ])("is not written by a command as %j", (extra) => {
    expect(update(documentWith({}), extra).ok).toBe(false);
  });

  it("is written by one command, undone in one step, and null is the absent value", () => {
    const before = toJson(documentWith({}));
    const set = update(documentWith({}), { paragraph_spacing: 8, vertical_align: "middle" });
    expect(set.ok).toBe(true);
    expect(textParagraphSpacingOf(set.text())).toBe(8);
    expect(textVerticalAlignOf(set.text())).toBe("middle");
    const spaced = set.store.getDocument();
    const cleared = update(spaced as Document, { paragraph_spacing: null, vertical_align: null });
    expect(cleared.ok).toBe(true);
    expect(rawText(written(cleared.store.getDocument() as Document))).toEqual(BODY);
    expect(set.store.undo()).toBeTruthy();
    expect(rawText(written(set.store.getDocument() as Document))).toEqual(rawText(JSON.parse(before)));
  });

  it.each([
    { line_limit: 1 },
    { line_limit: 100 },
    { wrap: "balance" },
    { wrap: "pretty", line_limit: 2 },
  ])("opens %j and declares the feature", (extra) => {
    const out = written(documentWith(extra));
    expect(rawText(out)).toMatchObject(extra);
    expect(load(documentWith(extra)).ok).toBe(true);
    expect(out.manifest.required_features).toEqual(["text.paragraph.2"]);
  });

  it.each([{ list_items: "none" }, { line_limit: "3" }, { line_limit: 101 }, { line_limit: 2.5 }, { wrap: true }])(
    "opens junk of that name: %j",
    (extra) => {
      expect(parseDocumentJson(JSON.stringify(documentWith(extra))).ok).toBe(true);
    },
  );

  it.each([
    ["one two three four", "one two three_four"],
    ["one two three four  ", "one two three_four  "],
    ["a\u2028b c d", "a\u2028b c_d"],
    ["zażółć gęślą jaźń ładnie", "zażółć gęślą jaźń_ładnie"],
    ["a b twelveletter elevenlette", "a b twelveletter_elevenlette"],
  ])("keeps the last two words of %j together", (text, expected) => {
    const at = prettyJoint(text)!;
    expect(`${text.slice(0, at)}_${text.slice(at + 1)}`).toBe(expected);
  });

  it.each([
    "",
    "one two three",
    "one two three  four",
    "one two three\u2028four",
    "one two three four\u2028",
    "a b thirteenlette elevenlette",
    "onetwothreefour",
  ])("keeps nothing together in %j", (text) => {
    expect(prettyJoint(text)).toBeNull();
  });

  it.each(["", "a\n", "a\u2028b"])("keeps the characters %j with a spacing", (characters) => {
    const document = documentWith({ paragraph_spacing: 4 }, characters);
    expect(rawText(written(document)).characters).toBe(characters);
    expect(load(document).ok).toBe(true);
  });

  it("turns forced breaks into line feeds when a command takes a text out of its blocks", () => {
    const blocks = () => documentWith({ paragraph_spacing: 4 }, "a\u2028b");
    const cleared = update(blocks(), { paragraph_spacing: null });
    expect(cleared.ok).toBe(true);
    expect(cleared.text().characters).toBe("a\nb");
    const still = update(blocks(), { paragraph_spacing: null, paragraph_indent: 8 });
    expect(still.text().characters).toBe("a\u2028b");
    // A text that never was in blocks keeps the character.
    const kept = update(documentWith({}, "a\u2028b"), { font_size: 20 });
    expect(kept.text().characters).toBe("a\u2028b");
  });
});

describe("font metrics", () => {
  it.each([
    ["Inter", "Inter-Regular.ttf"],
    ["Noto Sans Hebrew", "NotoSansHebrew-Regular.ttf"],
    ["Amiri", "Amiri-Regular.ttf"],
  ])("states for %s what its file says", (family, file) => {
    const bytes = readFileSync(new URL(`../../../benchmarks/native/text/fonts/${file}`, import.meta.url));
    expect(fontVerticalMetrics(new Uint8Array(bytes))).toEqual(BUNDLED_FONT_METRICS[family]);
  });

  it("gives nothing for a file that is no font", () => {
    expect(fontVerticalMetrics(new Uint8Array([1, 2, 3]))).toBeUndefined();
  });
});
