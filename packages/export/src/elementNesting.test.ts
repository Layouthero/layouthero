// 0.3.8: a button and a heading hold words and spans only, and no button or link stands inside another. A browser
// takes some of it and moves the rest out of its place; a validator refuses all of it.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const node = (id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, text: null, surface: null, ...over,
} as Node);
const text = (id: string, parent: string, more: Record<string, unknown> = {}, over: Partial<Node> = {}): Node =>
  node(id, parent, [], { kind: "text", text: { characters: "One\nTwo", font_size: 14, font_id: "inter", ...more } as Node["text"], ...over });

/** One control or heading with a frame, words, paragraphs, a list and a heading in it. */
function inside(role: string): Document {
  const nodes = [
    node("screen", null, ["outer"]),
    node("outer", "screen", ["box", "words"], { semantic_role: role }),
    node("box", "outer", ["deep", "blocks", "list", "title", "bar"]),
    text("deep", "box"),
    text("blocks", "box", { paragraph_spacing: 8 }),
    text("list", "box", { list_items: [{ start: 0, end: 7, kind: "bullet", level: 0 }] }),
    text("title", "box", {}, { semantic_role: "heading" }),
    node("bar", "box", ["inner"], { semantic_role: "header" }),
    node("inner", "bar", ["label"], { semantic_role: "button" }),
    text("label", "inner"),
    text("words", "outer"),
  ];
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("pg"), name: "P", ordered_root_ids: [parseId("screen")], nodes }],
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const BLOCKS = /^(div|p|h[1-6]|main|header|footer|ul|ol|li|section|nav)$/;

/** What stands where HTML does not allow it, as "p in button". */
function misplaced(html: string): string[] {
  const open: string[] = [];
  const wrong: string[] = [];
  for (const [, close, tag] of html.replace(/<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>/g, "").matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*?>/g)) {
    if (tag === "br" || tag === "meta" || tag === "link" || tag === "img") continue;
    if (close) { open.pop(); continue; }
    for (const holder of open) {
      if (/^(button|h2|p|span)$/.test(holder) && BLOCKS.test(tag!)) wrong.push(`${tag} in ${holder}`);
      if ((tag === "button" && /^(a|button)$/.test(holder)) || (tag === "a" && holder === "a")) wrong.push(`${tag} in ${holder}`);
    }
    open.push(tag!);
  }
  return [...new Set(wrong)];
}

const page = (document: Document, how: "html" | "tailwind") =>
  (how === "html" ? exportHtml(document, { format: "html" }) : exportTailwind(document)).files.filter((file) => file.path.endsWith(".html")).map((file) => file.content).join("\n");

describe.each(["button", "link", "heading"])("the layers inside a %s", (role) => {
  it.each(["html", "tailwind"] as const)("stand in elements it may hold, in %s", (how) => {
    const html = page(inside(role), how);
    expect(html).toContain("One");
    expect(misplaced(html)).toEqual([]);
  });

  it("are the same elements in React", () => {
    const react = exportReact(inside(role), { format: "react" }).files.map((file) => file.content).join("\n");
    const tagOf = (id: string) => new RegExp(`LH${id} = \\(\\) => React\\.createElement\\("([a-z0-9]+)"`).exec(react)?.[1];
    const block = role === "link";
    expect(["box", "deep", "title", "bar", "words"].map(tagOf)).toEqual(block ? ["div", "p", "h2", "header", "p"] : ["span", "span", "span", "span", "span"]);
    expect(tagOf("inner")).toBe(role === "heading" ? "button" : role === "link" ? "div" : "span");
    if (role !== "heading") expect(react).toMatch(/LHinner = [^\n]*role: "button"|LHinner = [^\n]*"role": "button"/);
  });
});

it("a page without a button, a link or a heading keeps its elements", () => {
  const html = page(inside("main"), "html");
  expect(html).toMatch(/<main[^>]*>.*<div[^>]*>.*<p /s);
  expect(misplaced(html)).toEqual([]);
});
