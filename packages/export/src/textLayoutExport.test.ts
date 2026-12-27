import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type TextBody } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./letters.test.util";

const BODY = { characters: "Hello\nworld", font_size: 16, font_id: "inter-regular-4.0" };

function documentWith(text: Record<string, unknown>, role: string | null = null): Document {
  const node = (id: string, parent: string | null, children: string[], over: Partial<Node>): Node =>
    ({
      id: parseId(id), kind: parent ? "text" : "frame", name: id,
      parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
      visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
      layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
      paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
      overrides: {}, semantic_role: null, ...over,
    }) as Node;
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{
        id: parseId("pg"), name: "P", ordered_root_ids: [parseId("root")],
        nodes: [
          node("root", null, ["t"], { paint: { kind: "none" } }),
          node("t", "root", [], { text: { ...BODY, ...text } as TextBody, semantic_role: role as Node["semantic_role"] }),
        ],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const html = (text: Record<string, unknown>, role: string | null = null) => {
  const result = exportHtml(documentWith(text, role), { format: "html" });
  const page = result.files.find((file) => file.path.endsWith(".html"))!.content;
  return { page, body: page.slice(page.indexOf("<body>")), diagnostics: result.diagnostics };
};
const react = (text: Record<string, unknown>) =>
  exportReact(documentWith(text), { format: "react" }).files.find((file) => file.path.endsWith(".tsx"))!.content;

describe("paragraphs in the export", () => {
  it("leaves a text without the fields as it was", () => {
    const out = html({});
    expect(out.body).toContain('<p class="lh-node lh-kind-text lh-id-t lh-t">Hello\nworld</p>');
    expect(out.page).not.toMatch(/__p|__v|__t|text-indent|clip-path|text-align-last/);
  });

  it("writes a paragraph per line with space before all but the first", () => {
    const out = html({ paragraph_spacing: 12 });
    expect(out.body).toContain('<p class="lh-t__p" dir="auto">Hello</p><p class="lh-t__p" dir="auto">world</p>');
    expect(out.body).toMatch(/<div class="lh-node lh-kind-text lh-id-t lh-t">/);
    expect(out.page).toContain(".lh-t__p + .lh-t__p {\n  margin-top: 12px;\n}");
  });

  it("keeps empty paragraphs and forced breaks", () => {
    expect(html({ paragraph_spacing: 4, characters: "" }).body).toContain('<p class="lh-t__p" dir="auto"><br></p>');
    expect(html({ paragraph_spacing: 4, characters: "a\n" }).body).toContain('>a</p><p class="lh-t__p" dir="auto"><br></p>');
    expect(html({ paragraph_indent: 8, characters: "a\u2028b\u2028" }).body).toContain(">a<br>b<br><br></p>");
    expect(html({ paragraph_indent: 8 }).page).toContain("text-indent: 8px;");
  });

  // WebKit shifts a justified right-to-left line by its trailing space under pre-wrap.
  it("justifies right-to-left text under pre-line where no space could be lost, and under pre-wrap otherwise", () => {
    const white = (fields: Record<string, unknown>) => /\.lh-t \{[^}]*?white-space: ([a-z-]+);/.exec(html(fields).page)![1];
    expect(white({ justify: true, characters: "هذا نص عربي\nسطر ثان" })).toBe("pre-line");
    expect(white({ justify: true, characters: "שלום עולם", paragraph_spacing: 4 })).toBe("pre-line");
    expect(white({ justify: true, characters: "Hello world" })).toBe("pre-wrap");
    expect(white({ characters: "هذا نص عربي" })).toBe("pre-wrap");
    for (const characters of ["هذا  نص", " هذا نص", "هذا نص ", "هذا \nنص", "هذا\u2028 نص", "هذا\tنص"]) {
      expect(white({ justify: true, characters, paragraph_spacing: 4 }), JSON.stringify(characters)).toBe("pre-wrap");
    }
  });

  it("splits styled parts and links by paragraph", () => {
    const out = html({ paragraph_spacing: 4, runs: [{ start: 3, end: 8, font_weight: 700, link: "https://example.com/" }] });
    expect(out.body).toContain('>Hel<a href="https://example.com/" rel="noopener noreferrer"><span class="lh-t__r1">lo</span></a></p>');
    expect(out.body).toContain('><a href="https://example.com/" rel="noopener noreferrer"><span class="lh-t__r1">wo</span></a>rld</p>');
    expect(out.page.match(/\.lh-t__r1 \{/g)).toHaveLength(1);
  });

  it("keeps the element of a heading and of a button, with spans for paragraphs", () => {
    for (const [role, tag] of [["heading", "h2"], ["button", "button"], ["link", "a"]] as const) {
      const out = html({ paragraph_spacing: 4 }, role);
      expect(out.body).toContain(`<${tag}`);
      expect(out.body).toContain('<span class="lh-t__p" dir="auto">Hello</span><span');
      expect(out.body).not.toContain("<p");
    }
  });

  it("justifies with the last line where the text is aligned", () => {
    expect(html({ justify: true }).page).toMatch(/text-align: justify;[^}]*text-align-last: start;/);
    expect(html({ justify: true, align: "right" }).page).toMatch(/text-align-last: right;/);
  });

  it("puts the text at the middle or bottom with a wrapper", () => {
    const middle = html({ vertical_align: "middle" });
    expect(middle.body).toContain('<span class="lh-t__v">Hello\nworld</span></p>');
    expect(middle.page).toContain("flex-direction: column;");
    expect(middle.page).toMatch(/\.lh-t__v \{[^}]*margin-top: auto;\n  margin-bottom: auto;/);
    expect(html({ vertical_align: "bottom" }).page).not.toMatch(/\.lh-t__v \{[^}]*margin-bottom/);
  });

  it("trims to cap height and baseline and keeps what reaches out above and below", () => {
    const out = html({ trim: "cap", line_height: 24 });
    // Inter at 16 px: content 19.36 px, half leading 2.32, ascender 15.5, cap 11.64.
    expect(out.page).toMatch(/\.lh-t__t \{[^}]*margin-top: -6\.1797px;\n  margin-bottom: -6\.1797px;/);
    expect(out.page).toContain("clip-path: inset(-6.1797px 0 -6.1797px 0);");
    expect(out.page).toContain("overflow: visible;");
    expect(out.diagnostics.filter((item) => item.ruleId === "TEXT_TRIM_UNAVAILABLE")).toEqual([]);
  });

  it("writes the same tree in React and Tailwind", () => {
    const fields = { paragraph_spacing: 12, vertical_align: "bottom" };
    const code = react(fields);
    expect(code).toContain('React.createElement("p", {key: 1, dir: "auto", style: {display: "block",margin: "0",marginTop: "12px"}}, "world")');
    expect(code).toContain('export const LHt = () => React.createElement("div", ');
    expect(code).toContain('React.createElement("div", {style: {display: "flow-root",marginTop: "auto",unicodeBidi: "inherit"}}, ');
    const tailwind = exportTailwind(documentWith(fields), {});
    const page = tailwind.files.find((file) => file.path.endsWith(".html"))!.content;
    expect(page).toContain('<div class="lh-t__v"><p class="lh-t__p" dir="auto">Hello</p>');
  });
});

describe("trim of a font of the project", () => {
  it("writes a trim of a project font only with its metrics, and says so without them", () => {
    const font = { sha256: "c".repeat(64), family: "Own", name: "own.ttf", weight: 400, license: "OFL-1.1", source: { kind: "file" } };
    const document = documentWith({ trim: "cap", font_id: `font:${"c".repeat(64)}@400` });
    (document as { fonts?: unknown[] }).fonts = [font];
    const without = exportHtml(document, { format: "html" });
    expect(without.diagnostics.map((item) => item.ruleId)).toContain("TEXT_TRIM_UNAVAILABLE");
    expect(without.files[0]!.content).not.toContain("clip-path");
    const metrics = { ascender: 0.9, descender: 0.2, lineGap: 0, capHeight: 0.7 };
    const given = exportHtml(document, { format: "html", fontMetrics: { [font.sha256]: metrics } });
    expect(given.diagnostics.map((item) => item.ruleId)).not.toContain("TEXT_TRIM_UNAVAILABLE");
    expect(given.files[0]!.content).toContain("margin-top: -3.2px;");
  });
});
