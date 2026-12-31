import { describe, expect, it } from "vitest";
import { CONTAINER_TAGS, TEXT_TAGS, parseId, type Document, type ElementSettings, type Node } from "@layouthero/core";
import { elementChoice, exportHtml, exportReact, exportReactProject, exportTailwind, pageOutline } from "./index";

type Spec = Partial<Omit<Node, "id" | "children">> & { id: string; in?: Spec[] };

function layer(spec: Spec, parent: string | null): Node[] {
  const { id, in: inside = [], ...over } = spec;
  const text = over.kind === "text";
  const node = {
    id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null,
    children: inside.map((child) => parseId(child.id)), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: text ? { kind: "solid", r: 0, g: 0, b: 0, a: 255 } : { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...(text ? { text: { characters: id, font_size: 16, font_id: "inter-regular-4.0" } } : {}),
    ...over,
  } as Node;
  return [node, ...inside.flatMap((child) => layer(child, id))];
}

function documentOf(roots: Spec[], components: Document["components"] = []): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", ordered_root_ids: roots.map((root) => parseId(root.id)), nodes: roots.flatMap((root) => layer(root, null)) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components,
  } as unknown as Document;
}

const frame = (id: string, element: ElementSettings | undefined, ...inside: Spec[]): Spec => ({ id, ...(element ? { element } : {}), in: inside });
const text = (id: string, element?: ElementSettings): Spec => ({ id, kind: "text", ...(element ? { element } : {}) });

interface Written { name: string; attributes: Record<string, string>; children: Written[] }

/** The elements of the body of the HTML export, as a tree. */
function read(markup: string): Written[] {
  const top: Written = { name: "", attributes: {}, children: [] };
  const open = [top];
  for (const [, close, name, attributes] of markup.matchAll(/<(\/?)([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*\/?>/g)) {
    if (close) {
      open.pop();
      continue;
    }
    const element: Written = { name: name!, attributes: Object.fromEntries([...attributes!.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)].map((found) => [found[1]!, found[2] ?? ""])), children: [] };
    open.at(-1)!.children.push(element);
    if (name !== "br") open.push(element);
  }
  return top.children;
}

function exported(document: Document) {
  const result = exportHtml(document, { format: "html" });
  const page = result.files.find((file) => file.path === "index.html")!.content;
  const roots = read(page.slice(page.indexOf("<body>") + 6, page.indexOf("</body>")))[0]!.children;
  const flat: Written[] = [];
  const walk = (items: Written[]) => items.forEach((item) => (flat.push(item), walk(item.children)));
  walk(roots);
  const of = (id: string): Written => flat.find((item) => (item.attributes.class ?? "").split(" ").includes(`lh-id-${id}`))!;
  const css = (id: string): string => new RegExp(`\\.lh-${id} \\{([^}]*)\\}`).exec(page)![1]!;
  return { page, of, css, found: result.diagnostics.filter((item) => item.ruleId.startsWith("ELEMENT_") || item.ruleId.startsWith("FORM_")) };
}

/** `element` of the given layer, and the tag it is written with. */
const tags = (document: Document, ...ids: string[]): string[] => {
  const out = exported(document);
  return ids.map((id) => out.of(id).name);
};

describe("tags of the record in HTML", () => {
  for (const tag of TEXT_TAGS) {
    it(`writes a text as ${tag}`, () => {
      // A list item stands in a list; alone it is written as a plain box.
      const document = tag === "li" ? documentOf([frame("list", { tag: "ul" }, text("t", { tag }))]) : documentOf([text("t", { tag })]);
      expect(tags(document, "t")).toEqual([tag]);
    });
  }

  for (const tag of CONTAINER_TAGS) {
    it(`writes a container as ${tag}`, () => {
      const document = tag === "li" ? documentOf([frame("list", { tag: "ul" }, frame("box", { tag }))]) : documentOf([frame("box", { tag })]);
      expect(tags(document, "box")).toEqual([tag]);
    });
  }

  it("lets the tag win over the role", () => {
    const document = documentOf([{ ...text("t", { tag: "h1" }), semantic_role: "heading" }, { id: "box", semantic_role: "button", element: { tag: "nav" } }]);
    expect(tags(document, "t", "box")).toEqual(["h1", "nav"]);
    expect(exported(document).css("box")).not.toContain("background-color: transparent");
  });

  it("writes a role, and no tag for it", () => {
    const out = exported(documentOf([{ id: "photo", kind: "image", element: { role: "img" } }, frame("bar", { role: "tablist" })]));
    expect([out.of("photo").name, out.of("photo").attributes.role]).toEqual(["div", "img"]);
    expect(out.of("bar").attributes.role).toBe("tablist");
  });
});

describe("the look stays", () => {
  it("takes the markers off lists and their items", () => {
    const out = exported(documentOf([frame("list", { tag: "ol" }, frame("one", undefined))]));
    expect(out.css("list")).toContain("list-style-type: none");
    expect(out.css("one")).toContain("list-style-type: none");
  });

  it("lays a button's text out from the top, on no background of the browser", () => {
    const out = exported(documentOf([text("t", { tag: "button" })]));
    expect(out.css("t")).toContain("flex-direction: column");
    expect(out.css("t")).toContain("background-color: transparent");
  });

  it("changes nothing without a record", () => {
    const plain = documentOf([frame("box", undefined, text("t"))]);
    const page = exported(plain).page;
    expect(page).not.toContain("list-style");
    expect(page).not.toContain("role=");
  });
});

describe("what HTML does not allow", () => {
  it("writes a child of a list without a tag as an item", () => {
    const document = documentOf([frame("list", { tag: "ul" }, text("a"), frame("b", undefined), text("c", { tag: "li" }))]);
    expect(tags(document, "list", "a", "b", "c")).toEqual(["ul", "li", "li", "li"]);
    expect(exported(document).found).toEqual([]);
  });

  // Safari's screen reader stops taking a list without markers for a list, unless the element says that it is one.
  it("says of a list that it is one, since its markers are taken off", () => {
    const document = documentOf([
      frame("ul", { tag: "ul" }, text("a")),
      frame("ol", { tag: "ol" }, text("b")),
      frame("tabs", { tag: "ul", role: "tablist" }, text("c")),
    ]);
    const out = exported(document);
    expect(["ul", "ol", "tabs"].map((id) => [out.of(id).name, out.of(id).attributes.role])).toEqual([["ul", "list"], ["ol", "list"], ["ul", "tablist"]]);
    expect(out.of("a").attributes.role).toBeUndefined();
    expect(out.found).toEqual([]);
  });

  it("keeps a list that cannot stay one as a box with the role, and says so", () => {
    const document = documentOf([frame("list", { tag: "ul" }, text("a"), text("h", { tag: "h2" }))]);
    const out = exported(document);
    expect([out.of("list").name, out.of("list").attributes.role]).toEqual(["div", "list"]);
    expect([out.of("a").name, out.of("a").attributes.role]).toEqual(["div", "listitem"]);
    expect(out.of("h").name).toBe("h2");
    expect(out.found.map((item) => [item.ruleId, item.nodeId?.value])).toEqual([["ELEMENT_LIST_NOT_KEPT", "list"]]);
  });

  it("writes an item outside a list as a box", () => {
    const out = exported(documentOf([frame("box", undefined, text("a", { tag: "li" }))]));
    expect(out.of("a").name).toBe("div");
    expect(out.found.map((item) => item.ruleId)).toEqual(["ELEMENT_ITEM_OUTSIDE_LIST"]);
  });

  it("writes a control inside a control as a box", () => {
    const document = documentOf([frame("card", { tag: "a" }, frame("row", undefined, text("buy", { tag: "button" })))]);
    const out = exported(document);
    expect([out.of("card").name, out.of("buy").name]).toEqual(["a", "div"]);
    expect(out.found.map((item) => [item.ruleId, item.nodeId?.value])).toEqual([["ELEMENT_NESTED_CONTROL", "buy"]]);
  });

  it("finds the control around a layer by its role too, once a tag is involved", () => {
    const document = documentOf([{ id: "outer", semantic_role: "button", in: [text("inner", { tag: "a" })] }]);
    expect(tags(document, "outer", "inner")).toEqual(["button", "span"]);
  });

  it("leaves controls that only have roles as they were", () => {
    const document = documentOf([{ id: "outer", semantic_role: "button", in: [{ id: "inner", semantic_role: "link" }] }]);
    expect(tags(document, "outer", "inner")).toEqual(["button", "a"]);
  });

  it("writes a form inside a form as a box", () => {
    const document = documentOf([frame("outer", { tag: "form" }, frame("inner", { tag: "form" }))]);
    expect(tags(document, "outer", "inner")).toEqual(["form", "div"]);
  });

  it("keeps buttons from sending, but the one that says so", () => {
    const out = exported(documentOf([frame("form", { tag: "form" }, text("a", { tag: "button" }), text("b", { tag: "button", submit: true }))]));
    expect([out.of("a").attributes.type, out.of("b").attributes.type]).toEqual(["button", "submit"]);
    expect(out.found.map((item) => [item.ruleId, item.severity])).toEqual([["FORM_SENDS_NOTHING", "info"]]);
  });

  it("names an empty button or link after its layer", () => {
    const out = exported(documentOf([frame("Close", { tag: "button" }), frame("Home", { tag: "a" }), text("t", { tag: "button" })]));
    expect([out.of("Close").attributes["aria-label"], out.of("Home").attributes["aria-label"], out.of("t").attributes["aria-label"]]).toEqual(["Close", "Home", undefined]);
  });
});

describe("components", () => {
  const card: Document["components"] = [
    {
      id: parseId("card"), name: "Card", root_node_id: parseId("tpl"), overrides_whitelist: ["paint"],
      nodes: [...layer({ id: "tpl", element: { tag: "article", role: "group" }, in: [text("title", { tag: "h3" })] }, null)],
    },
  ];
  const instance = (id: string, element?: ElementSettings): Spec => ({ id, kind: "instance", component_ref: parseId("card"), ...(element ? { element } : {}) });

  it("writes the component's tags, and the instance's own over them key by key", () => {
    const out = exported(documentOf([instance("one"), frame("list", { tag: "ul" }, instance("two", { tag: "li" }))], card));
    expect([out.of("one").name, out.of("one").attributes.role]).toEqual(["article", "group"]);
    expect([out.of("two").name, out.of("two").attributes.role]).toEqual(["li", "group"]);
    expect(out.page).toContain("<h3");
  });

  it("ignores a tag the drawn layer cannot take, and says so", () => {
    const out = exported(documentOf([instance("one", { tag: "h2" })], card));
    expect(out.of("one").name).toBe("div");
    expect(out.found.map((item) => [item.ruleId, item.nodeId?.value])).toEqual([["ELEMENT_TAG_IGNORED", "one"]]);
  });

  it("points a finding inside an instance at the instance", () => {
    const inside: Document["components"] = [{ ...card[0]!, nodes: layer({ id: "tpl", in: [text("title", { tag: "li" })] }, null) }];
    const out = exported(documentOf([instance("one")], inside));
    expect(out.found.map((item) => [item.ruleId, item.nodeId?.value])).toEqual([["ELEMENT_ITEM_OUTSIDE_LIST", "one"]]);
  });
});

describe("the other exporters write the same tags", () => {
  const document = documentOf([
    frame("nav", { tag: "nav" }, frame("list", { tag: "ul" }, text("a"))),
    text("t", { tag: "h1" }),
    frame("form", { tag: "form" }, text("send", { tag: "button", submit: true })),
    frame("bad", { tag: "ol" }, text("h", { tag: "h2" })),
    frame("status", { role: "status" }),
  ]);

  it("Tailwind", () => {
    const page = exportTailwind(document).files.find((file) => file.path === "index.html")!.content;
    for (const part of ["<nav ", "<ul ", "<li ", "<h1 ", "<form ", '<button type="submit" ', 'role="list"', 'role="status"']) {
      expect(page).toContain(part);
    }
    expect(page).toContain("[list-style-type:none]");
  });

  it("React", () => {
    const result = exportReact(document, { format: "react" });
    const code = result.files[0]!.content;
    for (const tag of ["nav", "ul", "li", "h1", "form", "button", "h2"]) expect(code).toContain(`React.createElement("${tag}"`);
    expect(code).toContain('type: "submit"');
    expect(code).toContain('role: "list"');
    expect(code).toContain('role: "status"');
    expect(code).toContain('listStyleType: "none"');
    expect(result.diagnostics.map((item) => item.ruleId)).toContain("ELEMENT_LIST_NOT_KEPT");
  });

  it("the React project", () => {
    const code = exportReactProject(document).files.find((file) => file.path === "src/components/Document.tsx")!.content;
    expect(code).toContain('React.createElement("nav"');
    expect(code).toContain('type: "submit"');
  });
});

describe("the outline of a page", () => {
  const document = documentOf([
    frame("head", { tag: "header" }, frame("menu", { tag: "nav" }, text("Home"))),
    frame("body", { tag: "main" }, text("Big", { tag: "h1" }), { ...text("Small"), semantic_role: "heading" }, { ...frame("gone", { tag: "aside" }), visible: false }, frame("find", { role: "search" })),
  ]);

  it("lists headings and landmarks in the order of the export", () => {
    expect(pageOutline(document, "pg").map((item) => [item.tag, item.layerId, item.depth, item.level, item.title])).toEqual([
      ["header", "head", 0, undefined, "head"],
      ["nav", "menu", 1, undefined, "menu"],
      ["main", "body", 0, undefined, "body"],
      ["h1", "Big", 1, 1, "Big"],
      ["h2", "Small", 1, 2, "Small"],
      ["search", "find", 1, undefined, "find"],
    ]);
  });

  it("points at the instance for what a component holds", () => {
    const card: Document["components"] = [{ id: parseId("card"), name: "Card", root_node_id: parseId("tpl"), overrides_whitelist: [], nodes: layer({ id: "tpl", in: [text("title", { tag: "h3" })] }, null) }];
    const [entry] = pageOutline(documentOf([{ id: "one", kind: "instance", component_ref: parseId("card") }], card), "pg");
    expect(entry).toMatchObject({ layerId: "one", tag: "h3", editable: false });
  });
});

describe("what the inspector offers", () => {
  it("says what a layer is without a record of its own", () => {
    const document = documentOf([text("t", { tag: "h1" }), frame("list", { tag: "ul" }, frame("one", undefined))]);
    expect(elementChoice(document, "t")).toMatchObject({ automatic: "p", written: "h1", tags: TEXT_TAGS });
    expect(elementChoice(document, "one")).toMatchObject({ automatic: "li", written: "li", tags: CONTAINER_TAGS });
    expect(elementChoice(document, "list")).toMatchObject({ automatic: "div", written: "ul" });
  });

  it("offers an instance what its component takes", () => {
    const card: Document["components"] = [{ id: parseId("card"), name: "Card", root_node_id: parseId("tpl"), overrides_whitelist: [], nodes: layer({ id: "tpl", element: { tag: "article" } }, null) }];
    const choice = elementChoice(documentOf([{ id: "one", kind: "instance", component_ref: parseId("card") }], card), "one")!;
    expect(choice).toMatchObject({ automatic: "article", tags: CONTAINER_TAGS });
  });

  it("offers a picture no tag", () => {
    expect(elementChoice(documentOf([{ id: "photo", kind: "image" }]), "photo")!.tags).toEqual([]);
  });
});

describe("the name of a button or link with no words in it", () => {
  const dot = (id: string): Spec => ({ id, kind: "rect" });
  const document = documentOf([
    frame("Close", { tag: "button" }, dot("cross")),
    frame("Home", { tag: "a" }, frame("box", undefined, dot("roof"))),
    frame("Buy", { tag: "button" }, text("label")),
    frame("Blank", { tag: "button" }, { ...text("gone"), visible: false }),
  ]);
  const named = ["Close", "Home", "Buy", "Blank"];
  const expected = ["Close", "Home", undefined, "Blank"];

  it("is its layer name in HTML", () => {
    const out = exported(document);
    expect(named.map((id) => out.of(id).attributes["aria-label"])).toEqual(expected);
  });

  it("is its layer name in React", () => {
    const code = exportReact(document, { format: "react" }).files[0]!.content;
    const label = (id: string) => new RegExp(`lh-id-${id}"[^\\n]*?"aria-label": "([^"]*)"`).exec(code)?.[1];
    expect(named.map(label)).toEqual(expected);
  });
});
