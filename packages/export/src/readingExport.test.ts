import { describe, expect, it } from "vitest";
import { parseId, withoutPrivateLayers, type AccessibilitySettings, type Document, type ElementSettings, type Node } from "@layouthero/core";
import { exportHtml, exportReact, exportReactProject, exportTailwind } from "./index";

type Own = Partial<Omit<Node, "id" | "children">>;
type Spec = Own & { id: string; in?: Spec[] };

function layer(spec: Spec, parent: string | null): Node[] {
  const { id, in: inside = [], ...over } = spec;
  const text = over.kind === "text";
  const node = {
    id: parseId(id), kind: "frame", name: `name of ${id}`, parent_id: parent ? parseId(parent) : null,
    children: inside.map((child) => parseId(child.id)), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: text ? { kind: "solid", r: 0, g: 0, b: 0, a: 255 } : { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...(text ? { text: { characters: id, font_size: 16, font_id: "inter-regular-4.0" } } : {}),
    ...over,
  } as Node;
  return [node, ...inside.flatMap((child) => layer(child, id))];
}

type Component = Document["components"][number];
const component = (id: string, root: Spec): Component =>
  ({ id: parseId(id), name: id, root_node_id: parseId(root.id), nodes: layer(root, null), overrides_whitelist: ["icon", "paint"] }) as unknown as Component;

function documentOf(roots: Spec[], components: Component[] = [], languages: { project?: string; pages?: (string | undefined)[] } = {}): Document {
  const count = languages.pages?.length ?? 1;
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: Array.from({ length: count }, (_, index) => ({
        id: parseId(`pg${index}`), name: `P${index}`,
        ordered_root_ids: index === 0 ? roots.map((root) => parseId(root.id)) : [],
        nodes: index === 0 ? roots.flatMap((root) => layer(root, null)) : [],
        ...(languages.pages?.[index] ? { language: languages.pages[index] } : {}),
      })),
      active_branch: null, revision: 1,
      ...(languages.project ? { language: languages.project } : {}),
    },
    tokens: [], components,
  } as unknown as Document;
}

const said = (accessibility: AccessibilitySettings, element?: ElementSettings): Own => ({ accessibility, ...(element ? { element } : {}) });
const picture = (id: string, record: AccessibilitySettings, over: Own = {}): Spec => ({ id, kind: "image", ...over, ...said(record, over.element ?? undefined) });
const box = (id: string, over: Own, ...inside: Spec[]): Spec => ({ id, ...over, in: inside });
const words = (id: string, over: Own = {}): Spec => ({ id, kind: "text", ...over });

const curve = { id: "c1", p0: { x: 3, y: 3 }, p1: { x: 21, y: 3 }, c1: { x: 9, y: 3 }, c2: { x: 15, y: 3 } };
const grid = { width: 24, height: 24, line_width: 2 };
const drawing = (name: string, label?: string) => ({ set: "lucide", name, version: "1", license: "ISC", ...(label ? { label } : {}) });
const icon = (id: string, record?: AccessibilitySettings, label?: string): Spec =>
  ({ id, kind: "rect", icon: drawing("search", label), surface: { curves: [curve], drawing_box: grid } as Node["surface"], ...(record ? said(record) : {}) });

/** The attributes of the element of a layer, and those of the drawing in it. */
function htmlOf(document: Document) {
  const result = exportHtml(document, { format: "html" });
  const page = result.files.find((file) => file.path === "index.html")!.content;
  const attributes = (tag: string): Record<string, string> =>
    Object.fromEntries([...tag.matchAll(/\s([a-z-]+)="([^"]*)"/g)].map((found) => [found[1]!, found[2]!]));
  const open = (id: string): RegExpExecArray => {
    const found = new RegExp(`<([a-z0-9]+)((?:\\s+[a-z-]+="[^"]*")*?)\\s+class="[^"]*\\blh-id-${id}\\b[^"]*"[^>]*>`).exec(page);
    if (!found) throw new Error(`no element of ${id}`);
    return found;
  };
  const of = (id: string): Record<string, string> => {
    const found = open(id);
    const { class: _, type: __, ...rest } = attributes(found[0]);
    return rest;
  };
  const svg = (id: string): Record<string, string> => {
    const found = open(id);
    const rest = page.slice(found.index + found[0].length);
    const { width: _, height: __, style: ___, ...said } = attributes(/^<svg[^>]*>/.exec(rest)![0]);
    return said;
  };
  return { page, of, svg, found: result.diagnostics.filter((item) => item.ruleId.startsWith("A11Y_")).map((item) => [item.ruleId, item.nodeId?.value]) };
}

describe("labels and alt text in HTML (export.reading.1)", () => {
  it("makes a picture with an alt text an image with that name, and hides a decorative one", () => {
    const out = htmlOf(documentOf([
      picture("photo", { alt: 'A dog "Rex" <3' }),
      { id: "line", kind: "rect", ...said({ decorative: true }) },
      { id: "dot", kind: "ellipse", ...said({ label: "Online" }) },
      box("shapes", said({ alt: "A chart" }), { id: "bar", kind: "rect" }),
    ]));
    expect(out.of("photo")).toEqual({ role: "img", "aria-label": "A dog &quot;Rex&quot; &lt;3" });
    expect(out.of("line")).toEqual({ "aria-hidden": "true" });
    expect(out.of("dot")).toEqual({ role: "img", "aria-label": "Online" });
    expect(out.of("shapes")).toEqual({ role: "img", "aria-label": "A chart" });
    expect(out.found).toEqual([]);
  });

  it("names controls, landmarks and layers with a role, the label before the alt text", () => {
    const out = htmlOf(documentOf([
      box("menu", said({ label: "Main menu", alt: "not this" }, { tag: "nav" }), words("home")),
      box("find", said({ label: "Site search" }, { role: "search" }), words("field")),
      words("more", said({ label: "Read about dogs" }, { tag: "a" })),
      box("send", said({ label: "Send" }, { tag: "button" })),
      words("title", said({ label: "The whole title" }, { tag: "h1" })),
      picture("figure", { alt: "A map" }, { kind: "frame", element: { tag: "figure" } }),
    ]));
    expect(out.of("menu")).toEqual({ "aria-label": "Main menu" });
    expect(out.of("find")).toEqual({ role: "search", "aria-label": "Site search" });
    expect(out.of("more")).toEqual({ tabindex: "0", "aria-label": "Read about dogs" });
    expect(out.of("send")).toEqual({ "aria-label": "Send" });
    expect(out.of("title")).toEqual({ "aria-label": "The whole title" });
    expect(out.of("figure")).toEqual({ "aria-label": "A map" });
    expect(out.found).toEqual([]);
  });

  it("gives an empty button its name only when nothing else does", () => {
    const out = htmlOf(documentOf([
      box("bare", { element: { tag: "button" } }),
      box("shown", { element: { tag: "button" } }, picture("cross", { alt: "Close" })),
      box("hidden", { element: { tag: "button" } }, picture("flourish", { decorative: true })),
      box("labelled", said({ label: "Open the menu" }, { tag: "button" }), icon("bars", undefined, "Bars")),
    ]));
    expect(out.of("bare")).toEqual({ "aria-label": "name of bare" });
    expect(out.of("shown")).toEqual({});
    expect(out.of("cross")).toEqual({ role: "img", "aria-label": "Close" });
    expect(out.of("hidden")).toEqual({ "aria-label": "name of hidden" });
    expect(out.of("labelled")).toEqual({ "aria-label": "Open the menu" });
    expect(out.svg("bars")).toEqual({ role: "img", "aria-label": "Bars" });
  });

  it("lets a drawing say it: the record of the layer over the label of the icon", () => {
    const out = htmlOf(documentOf([
      icon("own", undefined, "Search"),
      icon("named", { label: "Find a dog" }, "Search"),
      icon("described", { alt: "A magnifier" }),
      icon("quiet", { decorative: true }, "Search"),
      icon("silent"),
    ]));
    expect(out.svg("own")).toEqual({ role: "img", "aria-label": "Search" });
    expect(out.svg("named")).toEqual({ role: "img", "aria-label": "Find a dog" });
    expect(out.svg("described")).toEqual({ role: "img", "aria-label": "A magnifier" });
    expect(out.svg("quiet")).toEqual({ "aria-hidden": "true" });
    expect(out.svg("silent")).toEqual({ "aria-hidden": "true" });
    expect([out.of("named"), out.of("quiet")]).toEqual([{}, {}]);
  });

  it("marks only a chosen tab as selected", () => {
    const out = htmlOf(documentOf([
      words("first", said({ selected: true }, { tag: "button", role: "tab" })),
      words("second", { element: { tag: "button", role: "tab" } }),
      words("plain", said({ selected: true }, { tag: "button" })),
    ]));
    expect(out.of("first")).toEqual({ role: "tab", "aria-selected": "true" });
    expect(out.of("second")).toEqual({ role: "tab" });
    expect(out.of("plain")).toEqual({});
    expect(out.found).toEqual([["A11Y_SELECTED_IGNORED", "plain"]]);
  });

  it("leaves out what a screen reader would not read or must not lose, and says so", () => {
    const out = htmlOf(documentOf([
      words("para", said({ label: "Other words" })),
      box("card", said({ alt: "A card" }), words("price")),
      box("bar", said({ label: "Tools" }), box("go", { element: { tag: "button" } })),
      words("link", said({ decorative: true }, { tag: "a" })),
      box("note", said({ decorative: true }), words("important")),
    ]));
    for (const id of ["para", "card", "bar", "note"]) expect(out.of(id), id).toEqual({});
    expect(out.of("link"), "link").toEqual({ tabindex: "0" });
    expect(out.found).toEqual([
      ["A11Y_NAME_IGNORED", "para"],
      ["A11Y_NAME_IGNORED", "card"],
      ["A11Y_NAME_IGNORED", "bar"],
      ["A11Y_DECORATIVE_IGNORED", "link"],
      ["A11Y_DECORATIVE_IGNORED", "note"],
    ]);
  });
});

describe("what stays private", () => {
  const secrets = [
    box("vault", { semantic_role: "private", ...said({ label: "SECRET vault" }, { tag: "nav" }) }, picture("plan", { alt: "SECRET plan" })),
    box("team", { semantic_role: "confidential" }, box("inner", {}, icon("key", { label: "SECRET key" }))),
    { id: "mine", kind: "instance" as const, component_ref: parseId("closed"), ...said({ label: "SECRET own" }) },
    { id: "posing", kind: "instance" as const, component_ref: parseId("closed"), semantic_role: "button", ...said({ label: "SECRET role" }) },
    { id: "marked", kind: "instance" as const, component_ref: parseId("open"), semantic_role: "private", ...said({ label: "SECRET marked" }) },
    { id: "around", kind: "instance" as const, component_ref: parseId("holder") },
    picture("public", { alt: "A dog" }),
  ];
  const components = [
    component("closed", box("closed-root", { semantic_role: "private", ...said({ label: "SECRET component" }) }, picture("closed-art", { alt: "SECRET art" }))),
    component("open", box("open-root", {}, picture("open-art", { alt: "SECRET open art" }))),
    component("holder", box("holder-root", {}, { id: "nested", kind: "instance", component_ref: parseId("closed"), ...said({ label: "SECRET nested" }) })),
  ];

  it.each(["html", "react", "react-project", "tailwind"] as const)("keeps every description of them out of the %s export", (format) => {
    const document = withoutPrivateLayers(documentOf(secrets, components)).document;
    const result =
      format === "html" ? exportHtml(document, { format: "html" })
      : format === "react" ? exportReact(document, { format: "react" })
      : format === "tailwind" ? exportTailwind(document, {})
      : exportReactProject(document, {});
    const all = result.files.map((file) => file.content).join("\n") + JSON.stringify(result.diagnostics);
    expect(all).toContain("A dog");
    expect(all).not.toContain("SECRET");
  });
});

describe("the label of an icon (icons.1) in a private layer", () => {
  it("stays out of the export when private layers are left out", () => {
    const hidden = { ...icon("own", undefined, "SECRET plan"), semantic_role: "private" };
    const out = htmlOf(withoutPrivateLayers(documentOf([hidden, box("vault", { semantic_role: "confidential" }, icon("in", undefined, "SECRET inside"))])).document);
    expect(out.page).not.toContain("SECRET");
  });
});

describe("a box around described pictures", () => {
  it("is not written as one picture, which would swallow their words", () => {
    const out = htmlOf(documentOf([
      box("named", said({ label: "Our team" }), picture("anna", { alt: "Anna at her desk" })),
      box("hidden", said({ decorative: true }), box("in", {}, picture("jan", { alt: "Jan" }))),
      box("drawn", said({ label: "Actions" }), icon("glyph", undefined, "Search")),
      box("plain", said({ label: "A mountain" }), picture("art", { decorative: true })),
    ]));
    expect(out.of("named")).toEqual({});
    expect(out.of("anna")).toEqual({ role: "img", "aria-label": "Anna at her desk" });
    expect(out.of("hidden")).toEqual({});
    expect(out.of("drawn")).toEqual({});
    expect(out.of("plain")).toEqual({ role: "img", "aria-label": "A mountain" });
    expect(out.found).toEqual([["A11Y_NAME_IGNORED", "named"], ["A11Y_DECORATIVE_IGNORED", "hidden"], ["A11Y_NAME_IGNORED", "drawn"]]);
  });
});

describe("a button or a link of a private layer", () => {
  const controls = (said: string, language?: string) =>
    documentOf(
      [
        box("vault", { semantic_role: "private" },
          box("press", { semantic_role: "button" }),
          box("tagged", { element: { tag: "a" } }),
          box("worded", { element: { tag: "button" } }, words(said)),
        ),
        { id: "use", kind: "instance", component_ref: parseId("closed"), semantic_role: "button" },
      ],
      [component("closed", box("closed-root", { semantic_role: "private" }))],
      language ? { project: language } : {},
    );
  const names = (files: readonly { path: string; content: string }[]) =>
    files.flatMap((file) => [...file.content.matchAll(/aria-label"?[=:] ?"([^"]*)"/g)].map((found) => found[1]!)).sort();

  it("is left out of every export when private layers are omitted", () => {
    for (const language of [undefined, "pl", "de-AT"] as const) {
      const document = withoutPrivateLayers(controls("Buy", language)).document;
      for (const files of [exportHtml(document, { format: "html" }).files, exportReact(document, { format: "react" }).files]) {
        expect(files.map((file) => file.content).join("\n")).not.toContain("name of");
        expect(files.map((file) => file.content).join("\n")).not.toContain("Buy");
        expect(names(files)).toEqual([]);
      }
    }
  });
});

describe("a component layer that is hidden", () => {
  it("says nothing on the box its instance keeps", () => {
    const out = htmlOf(documentOf(
      [{ id: "i", kind: "instance", component_ref: parseId("c") }, { id: "own", kind: "instance", component_ref: parseId("c"), ...said({ alt: "SECRET own" }) }],
      [component("c", picture("r", { alt: "SECRET photo" }, { visible: false }))],
    ));
    expect(out.of("i")).toEqual({});
    expect(out.of("own")).toEqual({});
    expect(out.page).not.toContain("SECRET");
  });
});

describe("an instance in the export", () => {
  const card = component("card", box("card-root", said({ label: "Offer" }, { tag: "article" }), picture("card-art", { alt: "A mountain" })));
  const glyph = component("glyph", icon("glyph-root", { label: "Search" }));
  const swap = (name: string) => ({ icon: { icon: drawing(name), drawing_box: grid, curves: [curve] } });

  it("says its own words over the component's, and nothing of a drawing it has swapped", () => {
    const out = htmlOf(documentOf(
      [
        { id: "made", kind: "instance", component_ref: parseId("card") },
        { id: "changed", kind: "instance", component_ref: parseId("card"), ...said({ label: "Second offer" }) },
        { id: "same", kind: "instance", component_ref: parseId("glyph") },
        { id: "other", kind: "instance", component_ref: parseId("glyph"), overrides: swap("cart") },
        { id: "renamed", kind: "instance", component_ref: parseId("glyph"), overrides: swap("cart"), ...said({ label: "Basket" }) },
      ],
      [card, glyph],
    ));
    expect(out.of("made")).toEqual({ "aria-label": "Offer" });
    expect(out.of("changed")).toEqual({ "aria-label": "Second offer" });
    expect(out.of("made__card-art")).toEqual({ role: "img", "aria-label": "A mountain" });
    expect(out.svg("same")).toEqual({ role: "img", "aria-label": "Search" });
    expect(out.svg("other")).toEqual({ "aria-hidden": "true" });
    expect(out.svg("renamed")).toEqual({ role: "img", "aria-label": "Basket" });
  });
});

describe("the language of exported pages", () => {
  const english = words("The title of the page and more of it for you");
  const lang = (content: string) => /<html lang="([^"]*)"/.exec(content)![1];
  const langs = (files: readonly { path: string; content: string }[]) => files.filter((file) => file.path.endsWith(".html")).map((file) => lang(file.content));

  it("is the chosen one, the page's before the project's, and a guess only without one", () => {
    const of = (languages: Parameters<typeof documentOf>[2]) => langs(exportHtml(documentOf([english], [], languages), { format: "html" }).files);
    expect(of({})).toEqual(["en"]);
    expect(of({ project: "pl" })).toEqual(["pl"]);
    expect(of({ project: "pl", pages: ["cs"] })).toEqual(["cs"]);
    expect(of({ project: "pl", pages: [undefined, "de-CH"] })).toEqual(["pl", "de-CH"]);
    expect(of({ pages: [undefined, "fr"] })).toEqual(["en", "fr"]);
  });

  it("stands in React projects and Tailwind pages too", () => {
    const document = documentOf([english], [], { project: "pl" });
    expect(langs(exportReactProject(document, {}).files)).toEqual(["pl"]);
    expect(langs(exportTailwind(document, {}).files)).toEqual(["pl"]);
  });
});
