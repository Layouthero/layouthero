import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type TextBody, type TextListItem } from "@layouthero/core";
import { exportHtml, exportReact, exportReactProject, exportTailwind } from "./letters.test.util";

const BODY = { characters: "Ala\nBela\nCela\nDela", font_size: 16, font_id: "inter-regular-4.0" };
const bullet = (paragraph: number, level?: number): TextListItem => ({ paragraph, kind: "bullet", ...(level ? { level } : {}) });
const number = (paragraph: number, level?: number): TextListItem => ({ paragraph, kind: "number", ...(level ? { level } : {}) });

function documentWith(text: Record<string, unknown>, role: string | null = null): Document {
  const node = (id: string, parent: string | null, children: string[], over: Partial<Node>): Node =>
    ({
      id: parseId(id), kind: parent ? "text" : "frame", name: id,
      parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
      visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 160, rotation: 0 },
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

interface Element { name: string; attributes: Record<string, string>; children: (Element | string)[] }

/** The elements of the markup the exporters write: quoted attributes and no comments. */
function read(markup: string): Element {
  const top: Element = { name: "", attributes: {}, children: [] };
  const open = [top];
  for (const [token, close, name, attributes] of markup.matchAll(/<(\/?)([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*>|[^<]+/g)) {
    if (name === undefined) open.at(-1)!.children.push(token);
    else if (close) open.pop();
    else {
      const element: Element = {
        name,
        attributes: Object.fromEntries([...attributes!.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)].map((found) => [found[1]!, found[2] ?? ""])),
        children: [],
      };
      open.at(-1)!.children.push(element);
      if (name !== "br") open.push(element);
    }
  }
  return top;
}

const all = (element: Element): Element[] => [element, ...element.children.flatMap((child) => (typeof child === "string" ? [] : all(child)))];
const classes = (element: Element) => (element.attributes.class ?? "").split(" ");

/** The elements inside the element of the text layer, attributes left out but those of lists. */
function tree(body: string): string {
  const write = (child: Element | string): string => {
    if (typeof child === "string") return child;
    const attributes = ["data-marker", "role", "start", "dir"]
      .flatMap((name) => (name in child.attributes ? [` ${name}=${child.attributes[name]}`] : []))
      .join("");
    const inside = child.children.map(write).join("");
    return `<${child.name}${attributes}>${inside}${child.name === "br" ? "" : `</${child.name}>`}`;
  };
  return all(read(body)).find((element) => classes(element).includes("lh-t"))!.children.map(write).join("");
}

describe("lists in the export", () => {
  it("writes real lists nested as the levels say", () => {
    const out = html({ list_items: [bullet(0), number(1, 1), number(2, 1)] });
    expect(tree(out.body)).toBe(
      "<ul role=list><li data-marker=• dir=auto>Ala" +
        "<ol role=list start=1><li data-marker=1. dir=auto>Bela</li><li data-marker=2. dir=auto>Cela</li></ol>" +
        "</li></ul><p dir=auto>Dela</p>",
    );
    expect(out.page).toContain("content: attr(data-marker);");
    expect(out.page).toContain("list-style: none;");
    expect(out.diagnostics.filter((item) => item.ruleId.startsWith("TEXT_"))).toEqual([]);
  });

  it("starts a list at its number with its signs, and closes a list another kind interrupts", () => {
    const items: TextListItem[] = [
      { paragraph: 0, kind: "number", start: 4, prefix: "(", suffix: ")" },
      { paragraph: 1, kind: "number", start: 4, prefix: "(", suffix: ")" },
      bullet(2),
      { paragraph: 3, kind: "number" },
    ];
    expect(tree(html({ list_items: items }).body)).toBe(
      "<ol role=list start=4><li data-marker=(4) dir=auto>Ala</li><li data-marker=(5) dir=auto>Bela</li></ol>" +
        "<ul role=list><li data-marker=• dir=auto>Cela</li></ul>" +
        "<ol role=list start=1><li data-marker=1. dir=auto>Dela</li></ol>",
    );
  });

  it("keeps an empty item, an empty text and a forced break", () => {
    expect(tree(html({ characters: "a\n\nb", list_items: [bullet(0), bullet(1), bullet(2)] }).body)).toBe(
      "<ul role=list><li data-marker=• dir=auto>a</li><li data-marker=• dir=auto><br></li><li data-marker=• dir=auto>b</li></ul>",
    );
    expect(tree(html({ characters: "", list_items: [bullet(0)] }).body)).toBe(
      "<ul role=list><li data-marker=• dir=auto><br></li></ul>",
    );
    expect(tree(html({ characters: "a\u2028b\n", list_items: [bullet(0), bullet(1)] }).body)).toBe(
      "<ul role=list><li data-marker=• dir=auto>a<br>b</li><li data-marker=• dir=auto><br></li></ul>",
    );
    // An empty item with a list below it keeps its own line.
    expect(tree(html({ characters: "\nb", list_items: [bullet(0), bullet(1, 1)] }).body)).toBe(
      "<ul role=list><li data-marker=• dir=auto><br><ul role=list><li data-marker=◦ dir=auto>b</li></ul></li></ul>",
    );
  });

  it("indents each list by its longest marker and places the marker before the item", () => {
    const page = html({ list_items: [bullet(0), number(1, 1)] }).page;
    expect(page).toContain("padding-inline-start: 1.5em;");
    expect(page).toContain("inset-inline-end: calc(100% - 1.1em);");
    const long = html({ list_items: [{ paragraph: 0, kind: "number", start: 100000 }] }).page;
    expect(long).toContain("padding-inline-start: 4.6em;");
    expect(long).toContain("inset-inline-end: calc(100% - 4.2em);");
  });

  it("puts the space between items and between paragraphs where each belongs", () => {
    const margins = (text: Record<string, unknown>) => {
      const out = html(text);
      const blocks = all(read(out.body)).filter((element) => element.name === "p" || element.name === "li");
      return blocks.map((block) => {
        const found = classes(block).map((name) => new RegExp(`\\.${name} \\{\\n  margin-top: (\\d+)px;`).exec(out.page)?.[1]).find(Boolean);
        return Number(found ?? 0);
      });
    };
    const items = [bullet(1), bullet(2)];
    expect(margins({ list_items: items, paragraph_spacing: 10, list_spacing: 3 })).toEqual([0, 10, 3, 10]);
    expect(margins({ list_items: items, paragraph_spacing: 10 })).toEqual([0, 10, 10, 10]);
    expect(margins({ list_items: items, list_spacing: 3 })).toEqual([0, 0, 3, 0]);
  });

  it("lets hanging bullets stand outside the box of the text", () => {
    const hanging = html({ list_items: [bullet(0), bullet(1, 1)], hanging_bullets: true }).page;
    expect(hanging).toContain("overflow: visible;");
    expect(hanging).toContain("clip-path: inset(0px -2.5em 0px -2.5em);");
    expect(hanging).toContain("padding-inline-start: 0em;");
    expect(hanging).toContain("inset-inline-end: calc(100% + 0.4em);");
    expect(html({ list_items: [bullet(0)] }).page).not.toContain("clip-path");
    // Without items the setting changes nothing.
    expect(html({ hanging_bullets: true }).body).toContain('lh-t">Ala\nBela\nCela\nDela</p>');
  });

  it("escapes what a marker is made of", () => {
    const body = html({ list_items: [{ paragraph: 0, kind: "bullet", bullet: "\"<b>" }] }).body;
    expect(body).toContain('data-marker="&quot;&lt;b&gt;"');
  });

  it("writes a list in a link or a button layer without them, and says so", () => {
    for (const role of ["button", "link"]) {
      const out = html({ list_items: [bullet(0)] }, role);
      expect(out.body).not.toMatch(/<(button|a)\b/);
      expect(out.body).toContain("<ul");
      expect(out.diagnostics.map((item) => item.ruleId)).toContain("TEXT_LIST_INTERACTIVE");
    }
  });

  it("writes spans with list roles in an element that takes no list", () => {
    const out = html({ list_items: [bullet(0), bullet(1, 1)] }, "heading");
    expect(out.body).not.toMatch(/<(ul|li|p)\b/);
    expect(tree(out.body)).toContain("<span role=list><span data-marker=• role=listitem dir=auto>Ala<span role=list>");
  });

  it("writes the same tree in React and Tailwind, with the rules of the markers", () => {
    const text = { list_items: [bullet(0), number(1, 1)] };
    const result = exportReact(documentWith(text), { format: "react" });
    const tsx = result.files.find((file) => file.path.endsWith(".tsx"))!.content;
    const css = result.files.find((file) => file.path.endsWith(".css"))!.content;
    expect(tsx).toContain('React.createElement("ul", {key: 0, role: "list", className: "lh-t__list"}');
    expect(tsx).toContain('React.createElement("ol", {key: 0, role: "list", start: 1, className: "lh-t__list"}');
    expect(tsx).toContain('"data-marker": "1."');
    expect(tsx).toContain(`import "./${result.files.find((file) => file.path.endsWith(".css"))!.path}";`);
    expect(css).toContain("content: attr(data-marker);");
    const tailwind = exportTailwind(documentWith(text), {});
    const page = tailwind.files.find((file) => file.path.endsWith(".html"))!.content;
    expect(tree(page.slice(page.indexOf("<body>")))).toContain("<ul role=list><li data-marker=• dir=auto>Ala<ol");
    expect(tailwind.files.find((file) => file.path === "tailwind.css")!.content).toContain("content: attr(data-marker);");
  });
});

describe("the side an item takes", () => {
  it("lets every item take the alignment of its text in its own direction, not the side of the element around it", () => {
    // Browsers give li `text-align: match-parent`, which would put right-to-left items on the left.
    for (const result of [exportHtml(documentWith({ list_items: [bullet(0)] }), { format: "html" }), exportReact(documentWith({ list_items: [bullet(0)] }), { format: "react" }), exportTailwind(documentWith({ list_items: [bullet(0)] }), {})]) {
      const written = result.files.map((file) => file.content).join("\n");
      expect(written).toMatch(/__li \{[^}]*text-align: inherit;/);
    }
  });
});

describe("the React project", () => {
  it("has in its stylesheet every rule that a class of a list needs, not only the single file", () => {
    const items = [bullet(0), number(1, 1), bullet(2)];
    for (const text of [{ list_items: items }, { list_items: items, hanging_bullets: true, list_spacing: 5, paragraph_spacing: 9 }]) {
      const files = exportReactProject(documentWith(text), {}).files;
      const components = files.find((file) => file.path === "src/components/Document.tsx")!.content;
      const styles = files.find((file) => file.path === "src/styles.css")!.content;
      const classes = new Set([...components.matchAll(/className: "([^"]*__[^"]*)"/g)].flatMap((found) => found[1]!.split(" ")));
      expect(classes.size).toBeGreaterThanOrEqual(3);
      for (const name of classes) expect(styles, name).toMatch(new RegExp(`\\.${name}(::before)? \\{`));
      expect(styles).toContain("content: attr(data-marker);");
      // The same rules as the single file has beside its components.
      const single = exportReact(documentWith(text), { format: "react" }).files.find((file) => file.path.endsWith(".css"))!.content;
      for (const rule of single.match(/^\.LH\S*__[^{]*\{[^}]*\}/gm) ?? single.match(/^\.\S*__[^{]*\{[^}]*\}/gm)!) expect(styles).toContain(rule);
    }
  });
});
