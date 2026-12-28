// @vitest-environment jsdom
// 0.3.8: what the style sheet of an export shows under the flags of a control is what an export of the same page
// with the member of `stateMember` placed shows. All sets of looks and all flags, read through the cascade.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, PINNED_FONT_ID, createOwnerActor, parseId, stateMember, withoutPrivateLayers, type Component, type ControlStateFlags, type Document, type Node, type Operation } from "@layouthero/core";
import { angularRasterTargets, exportFaces, exportFittedWebsite, exportHtml, exportReact, exportReactProject, exportTailwind } from "@layouthero/export";
import { node, page, screen, setOf, widthCase, STATES, VALUE, VALUES, type State } from "./controlStates.test.util.ts";

interface Rule {
  selector: string;
  declarations: Array<[string, string]>;
  media: string;
}

/** The rules of a style sheet in their order, each with the media condition around it. */
function rulesOf(css: string): Rule[] {
  const rules: Rule[] = [];
  const media: string[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const token = /\s*(?:@media\s+([^{]+)\{|([^{}@]+)\{([^{}]*)\}|(\}))/y;
  for (let found = token.exec(text); found; found = token.exec(text)) {
    if (found[1] !== undefined) media.push(found[1].trim());
    else if (found[4] !== undefined) media.pop();
    else
      rules.push({
        selector: found[2]!.trim(),
        media: media.join(" and "),
        declarations: found[3]!.split(";").flatMap((line): Array<[string, string]> => {
          const at = line.indexOf(":");
          return at < 0 ? [] : [[line.slice(0, at).trim(), line.slice(at + 1).trim()]];
        }),
      });
  }
  return rules;
}

/** `(hover: hover)` holds; width conditions are read against `width`. */
const applies = (media: string, width: number): boolean =>
  media === "" ||
  media.split(/\s+and\s+/).every((part) => {
    // `(0px <= width < 768px)` and `(width >= 768px)`.
    const between = /^\(([\d.]+)px <= width < ([\d.]+)px\)$/.exec(part);
    const from = /^\(width >= ([\d.]+)px\)$/.exec(part);
    if (between) return width >= Number(between[1]) && width < Number(between[2]);
    if (from) return width >= Number(from[1]);
    return /hover:\s*hover/.test(part);
  });

/** Splits a selector list at its commas, not those inside brackets. */
const selectors = (list: string): string[] => list.split(/,(?![^(]*\))/).map((item) => item.trim());
const specificity = (selector: string): number => (selector.replace(/:not\(([^()]*(\([^()]*\))?)\)/g, " $1").match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) ?? []).length;
/** The states a test sets stand in attributes, which count the same as their pseudo classes. */
const asAttributes = (selector: string): string => selector.replaceAll(":hover", "[data-h]").replaceAll(":focus-visible", "[data-f]").replaceAll(":active", "[data-a]");

function styleOf(element: Element, rules: readonly Rule[], width: number): Map<string, string> {
  const found = new Map<string, { weight: number; value: string }>();
  rules.forEach((rule, order) => {
    if (!applies(rule.media, width)) return;
    const matching = selectors(rule.selector).filter((selector) => !selector.includes("::") && element.matches(asAttributes(selector)));
    if (matching.length === 0) return;
    const weight = Math.max(...matching.map(specificity)) * 1_000_000 + order;
    for (const [property, written] of rule.declarations) {
      const important = written.endsWith("!important");
      const value = written.replace(/\s*!important$/, "");
      const rank = weight + (important ? 1e12 : 0);
      if ((found.get(property)?.weight ?? -1) <= rank) found.set(property, { weight: rank, value });
    }
  });
  return new Map([...found].filter(([, { value }]) => value !== "revert").map(([property, { value }]) => [property, value]));
}

/** What is seen of an element: its declarations, its own words and the elements shown in it. */
interface Seen {
  style: string;
  words: string;
  inside: Seen[];
}

function seen(element: Element, rules: readonly Rule[], width: number): Seen[] {
  const style = styleOf(element, rules, width);
  if (style.get("display") === "none") return [];
  const inside = [...element.children].flatMap((child) => seen(child, rules, width));
  const words = [...element.childNodes].filter((child) => child.nodeType === 3).map((child) => child.textContent!.trim()).join("");
  // The wrappers of the words of each look are no boxes.
  if (element.classList.contains("lh__w")) return words ? [{ style: "", words, inside }] : inside;
  style.delete("outline");
  style.delete("display");
  return [{ style: [...style].sort().map(([property, value]) => `${property}:${value}`).join(";"), words, inside: inside.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) }];
}

/** The words of a layer and of the wrappers around them, however a look wraps them. */
function flat(item: Seen): Seen {
  const inside = item.inside.map(flat);
  const bare = inside.filter((child) => child.style === "" && child.inside.length === 0);
  return { style: item.style, words: item.words + bare.map((child) => child.words).join(""), inside: inside.filter((child) => !bare.includes(child)) };
}

function load(source: Document) {
  const result = exportHtml(source, { format: "html" });
  const html = result.files.find((file) => file.path.endsWith(".html"))!.content;
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const css = [...parsed.querySelectorAll("style")].map((style) => style.textContent).join("\n") + result.files.filter((file) => file.path.endsWith(".css")).map((file) => file.content).join("\n");
  return { parsed, rules: rulesOf(css), css, html };
}

/** The control of the instance as the page shows it, with the flags set on its element. */
function shown(loaded: ReturnType<typeof load>, flags: Partial<ControlStateFlags>, width = 1440): Seen {
  const element = loaded.parsed.querySelector(".lh-id-one")!;
  const set = (name: string, on: boolean | undefined) => (on ? element.setAttribute(name, "") : element.removeAttribute(name));
  set("data-h", flags.hovered);
  set("data-f", flags.focused);
  set("data-a", flags.pressed);
  const native = element.tagName === "BUTTON";
  const before = element.getAttribute(native ? "disabled" : "aria-disabled");
  if (flags.disabled) element.setAttribute(native ? "disabled" : "aria-disabled", native ? "" : "true");
  const out = flat(seen(element, loaded.rules, width)[0]!);
  if (flags.disabled && before === null) element.removeAttribute(native ? "disabled" : "aria-disabled");
  return out;
}

const subsets = Array.from({ length: 15 }, (_, mask) => STATES.filter((__, at) => (mask + 1) & (1 << at)));
const combinations = Array.from({ length: 16 }, (_, mask): ControlStateFlags => ({ hovered: Boolean(mask & 1), focused: Boolean(mask & 2), pressed: Boolean(mask & 4), disabled: Boolean(mask & 8) }));
const said = (flags: ControlStateFlags) => Object.entries(flags).filter(([, on]) => on).map(([name]) => name).join("+") || "rest";

describe.each(["button", "link"] as const)("a %s with looks, exported as HTML", (role) => {
  const placed = new Map<string, Seen>();
  const expected = (value: string): Seen => {
    let found = placed.get(value);
    if (!found) placed.set(value, (found = shown(load(page(STATES, value, role)), {})));
    return found;
  };

  it("shows under every flag the member stateMember names, whichever looks the set has", () => {
    const wrong: string[] = [];
    for (const looks of subsets) {
      const loaded = load(page(looks, "Default", role));
      for (const flags of combinations) {
        const value = stateMember(setOf(looks), ["Default"], flags)!.values[0]!;
        if (JSON.stringify(shown(loaded, flags)) !== JSON.stringify(expected(value))) wrong.push(`${looks.join(",")} under ${said(flags)}: not ${value}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("shows the member the instance stands on, and the others under their flags", () => {
    const wrong: string[] = [];
    for (const standing of VALUES) {
      const loaded = load(page(STATES, standing, role));
      for (const flags of combinations) {
        // An instance on the disabled value is a disabled element.
        const whole = { ...flags, disabled: flags.disabled || standing === VALUE.disabled };
        const value = stateMember(setOf(STATES), [standing], whole)!.values[0]!;
        if (JSON.stringify(shown(loaded, flags)) !== JSON.stringify(expected(value))) wrong.push(`${standing} under ${said(flags)}: not ${value}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("a look in a width range", () => {
  const loaded = load(widthCase());
  const at = (flags: Partial<ControlStateFlags>, width: number) => {
    const element = loaded.parsed.querySelector(".lh-id-one")!;
    element.toggleAttribute("data-h", Boolean(flags.hovered));
    element.toggleAttribute("data-f", Boolean(flags.focused));
    return styleOf(element, loaded.rules, width);
  };
  const look = (flags: Partial<ControlStateFlags>, width: number) => {
    const style = at(flags, width);
    return { padding: style.get("padding") ?? style.get("padding-left"), fill: style.get("background") ?? style.get("background-color") };
  };

  it("keeps the padding of the width under every flag", () => {
    const rest = look({}, 390);
    const wide = look({}, 1000);
    expect(rest.padding).toContain("8px");
    expect(wide.padding).toContain("16px");
    const hover = look({ hovered: true }, 390);
    expect(hover.padding).toBe(rest.padding);
    expect(hover.fill).not.toBe(rest.fill);
    expect(look({ hovered: true }, 1000).padding).toBe(wide.padding);
    const both = look({ hovered: true, focused: true }, 390);
    expect(both.padding).toBe(rest.padding);
    expect(both.fill).not.toBe(hover.fill);
    expect(both).toEqual(look({ focused: true }, 390));
  });

  it("draws the stroke of the focus look in both widths, and no outline beside it", () => {
    for (const width of [390, 1000]) {
      const focused = at({ focused: true }, width);
      expect(focused.get("outline")).toBe("none");
      expect([...focused].join(";")).toContain("rgb(200,0,0)");
      expect([...at({ hovered: true }, width)].join(";")).not.toContain("rgb(200,0,0)");
      expect(at({ hovered: true }, width).get("outline")).toBeUndefined();
    }
  });
});

describe("a control inside a control", () => {
  const inner = (value: string, fill: number): Component => {
    const id = value.toLowerCase();
    return {
      id: parseId(id), name: value, root_node_id: parseId(`${id}-root`), overrides_whitelist: [],
      nodes: [node(`${id}-root`, null, [], { name: "Root", semantic_role: "button", paint: { kind: "solid", r: 0, g: fill, b: 0, a: 255 } })],
    };
  };
  const outer = (value: string, fill: number): Component => {
    const id = value.toLowerCase();
    return {
      id: parseId(id), name: value, root_node_id: parseId(`${id}-root`), overrides_whitelist: [],
      nodes: [
        node(`${id}-root`, null, [`${id}-in`], { name: "Card", semantic_role: "button", paint: { kind: "solid", r: fill, g: 0, b: 0, a: 255 } }),
        node(`${id}-in`, `${id}-root`, [], { kind: "instance", name: "Inner", component_ref: parseId("rest") }),
      ],
    };
  };
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", ordered_root_ids: [parseId("one")], nodes: [node("one", null, [], { kind: "instance", component_ref: parseId("default") })] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [inner("Rest", 10), inner("Over", 90), outer("Default", 10), outer("Hover", 90)],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner") });
  const sets = (id: string, values: string[]): Operation => ({ kind: "CreateComponentSet", set: { id: parseId(id), name: id, axes: [{ name: "State", values, states: { hover: values[1]! } }], members: values.map((value) => ({ component_id: parseId(value.toLowerCase()), values: [value] })) } });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [sets("inner", ["Rest", "Over"]), sets("outer", ["Default", "Hover"])] });
  if (!result.ok) throw new Error(result.error.message);
  const loaded = load(store.getDocument() as Document);
  const card = loaded.parsed.querySelector(".lh-id-one")!;
  const button = card.querySelector("[class*=lh-id-one__]")!;
  const fills = (hovered: Element[]) => {
    for (const element of [card, button]) element.toggleAttribute("data-h", hovered.includes(element));
    return [card, button].map((element) => styleOf(element, loaded.rules, 1000).get("background") ?? styleOf(element, loaded.rules, 1000).get("background-color"));
  };

  it("writes no button in a button", () => {
    expect(card.tagName).toBe("BUTTON");
    // A button holds no block either.
    expect(button.tagName).toBe("SPAN");
    expect([button.getAttribute("role"), button.getAttribute("tabindex")]).toEqual(["button", "0"]);
  });

  it("lets each react alone, and the outer one stay hovered under the inner", () => {
    const rest = fills([]);
    const outerOnly = fills([card]);
    // A pointer over the inner one is over the outer one too.
    const both = fills([card, button]);
    expect(outerOnly[0]).not.toBe(rest[0]);
    expect(outerOnly[1]).toBe(rest[1]);
    expect(both[0]).toBe(outerOnly[0]);
    expect(both[1]).not.toBe(rest[1]);
  });
});

describe("the words of each look", () => {
  const make = (value: string, words: string | null): Component => {
    const id = value.toLowerCase();
    return {
      id: parseId(id), name: value, root_node_id: parseId(`${id}-root`), overrides_whitelist: [],
      nodes: [
        node(`${id}-root`, null, words === null ? [`${id}-dot`] : [`${id}-label`, `${id}-dot`], { name: "Root", semantic_role: "button" }),
        ...(words === null ? [] : [node(`${id}-label`, `${id}-root`, [], { kind: "text", name: "Label", text: { characters: words, font_size: 14, font_id: PINNED_FONT_ID } })]),
        node(`${id}-dot`, `${id}-root`, [], { name: "Dot", paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } }),
      ],
    };
  };
  const parts = (document: Document) => {
    const loaded = load(document);
    const element = loaded.parsed.querySelector(".lh-id-one")!;
    const words = (flags: string[]) => {
      for (const name of ["data-h", "data-a"]) element.toggleAttribute(name, flags.includes(name));
      const read = (item: Element): string =>
        styleOf(item, loaded.rules, 1000).get("display") === "none" ? "" : [...item.childNodes].map((child) => (child.nodeType === 3 ? child.textContent!.trim() : read(child as Element))).join("");
      return read(element);
    };
    return { ...loaded, element, words };
  };

  it("stand in the page once each, and only the words of the shown look are seen", () => {
    const made = parts(screen([make("Default", "Buy"), make("Hover", "Buy now"), make("Down", "Buying")], ["Default", "Hover", "Down"], { hover: "Hover", pressed: "Down" }));
    for (const shown of ["Buy", "Buy now", "Buying"]) expect(made.html.split(`>${shown}<`)).toHaveLength(2);
    expect([made.words([]), made.words(["data-h"]), made.words(["data-a"]), made.words(["data-h", "data-a"])]).toEqual(["Buy", "Buy now", "Buying", "Buying"]);
    expect(made.element.hasAttribute("aria-label")).toBe(false);
  });

  it("keep a name on a control that loses its words under a look", () => {
    const made = parts(screen([make("Default", "Buy"), make("Hover", null)], ["Default", "Hover"], { hover: "Hover" }));
    expect(made.words([])).toBe("Buy");
    // The name stands where only a screen reader takes it.
    expect(made.words(["data-h"])).not.toContain("Buy");
    expect(made.words(["data-h"]).length).toBeGreaterThan(0);
    expect(made.css).toContain(".lh__name");
  });
});

describe("what a look writes beside its declarations", () => {
  /** A button whose label is another under the pointer. */
  const make = (value: string, label: Partial<Node>, root: Partial<Node> = {}): Component => {
    const id = value.toLowerCase();
    return {
      id: parseId(id), name: value, root_node_id: parseId(`${id}-root`), overrides_whitelist: [],
      nodes: [
        node(`${id}-root`, null, [`${id}-label`], { name: "Root", semantic_role: "button", ...root }),
        node(`${id}-label`, `${id}-root`, [], { kind: "text", name: "Label", text: { characters: "Read more", font_size: 14, font_id: PINNED_FONT_ID }, ...label } as Partial<Node>),
      ],
    };
  };
  const looks = (rest: Component, hover: Component) => load(screen([rest, hover], ["Default", "Hover"], { hover: "Hover" }));
  const fill = { id: "f", visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "solid" as const, color: { r: 200, g: 0, b: 0, a: 255 } } };

  it("names every part of a rule for painted letters as a browser reads it", () => {
    const made = looks(make("Default", {}), make("Hover", { surface: { on_content: true, fills: [{ ...fill, opacity: 0.5 }, { ...fill, id: "g" }] } } as Partial<Node>));
    const marked = made.rules.filter((rule) => rule.selector.includes("::selection"));
    expect(marked.length).toBeGreaterThan(0);
    for (const rule of marked) {
      const [own, inside] = selectors(rule.selector);
      expect(own).toMatch(/[\w-]::selection$/);
      expect(inside).toMatch(/[\w-] ::selection$/);
    }
    expect(made.css).not.toMatch(/u0000|\0/);
  });

  it("writes the rules of a link in the words of a look for the element the words stand in", () => {
    const link = { runs: [{ start: 0, end: 4, link: "https://example.com/" }] };
    const text = (characters: string) => ({ text: { characters, font_size: 14, font_id: PINNED_FONT_ID, ...link } }) as Partial<Node>;
    const made = looks(make("Default", {}, { semantic_role: null }), make("Hover", text("Read all of it"), { semantic_role: null }));
    const anchor = made.parsed.querySelector('a[href="https://example.com/"]')!;
    expect(anchor).not.toBeNull();
    expect(styleOf(anchor, made.rules, 1440).get("text-decoration")).toBe("none");
    expect(styleOf(anchor, made.rules, 1440).get("color")).toBe("inherit");
  });

  it("gives a layer that only a look puts into another mode the colors of that mode", () => {
    const ink = parseId("ink");
    const label = { text: { characters: "Read more", font_size: 14, font_id: PINNED_FONT_ID }, paint: { kind: "solid", r: 10, g: 10, b: 10, a: 255 } } as unknown as Partial<Node>;
    const document = screen([make("Default", label), make("Hover", label)], ["Default", "Hover"], { hover: "Hover" });
    document.token_collections = [{ id: parseId("theme"), name: "Theme", modes: [{ id: "light", name: "Light" }, { id: "dark", name: "Dark" }] }];
    document.tokens = [{ id: ink, name: "ink", kind: { kind: "color" }, value: { r: 10, g: 10, b: 10, a: 255 }, alias: null, collection: parseId("theme"), mode_values: { dark: { value: { r: 240, g: 240, b: 240, a: 255 } } } } as unknown as Document["tokens"][number]];
    for (const component of document.components) component.nodes[1]!.token_bindings = { fill: ink };
    document.components[1]!.nodes[0]!.modes = { theme: "dark" };
    const made = load(document);
    const under = made.rules.filter((rule) => rule.selector.includes(":hover")).flatMap((rule) => rule.declarations);
    expect(under.some(([property, value]) => property.startsWith("--lh-token-") && value.replaceAll(" ", "") === "rgba(240,240,240,1)")).toBe(true);
  });
});

describe("the Tailwind export of a control with looks", () => {
  const read = (document: Document) => {
    const result = exportTailwind(document);
    const file = (end: string) => result.files.find((item) => item.path.endsWith(end))!.content;
    return { html: file("index.html"), css: file("tailwind.css"), parsed: new DOMParser().parseFromString(file("index.html"), "text/html") };
  };
  const classes = (element: Element) => element.className.split(/\s+/);

  it("writes the states of a layer as variants, and those of a layer inside as group variants", () => {
    const made = read(page(STATES, "Default", "button"));
    const control = classes(made.parsed.querySelector(".lh-id-one")!);
    expect(control).toEqual(expect.arrayContaining(["group/lh-g1", "hover:bg-[rgb(80,0,0)]", "focus-visible:bg-[rgb(120,0,0)]", "active:bg-[rgb(160,0,0)]", "disabled:bg-[rgb(200,0,0)]"]));
    expect(control).toContain("focus-visible:[outline:none]");
    const words = classes(made.parsed.querySelector("[class*=lh-id-one__]")!);
    expect(words.some((name) => name.startsWith("group-hover/lh-g1:"))).toBe(true);
    // Nothing is left in the style sheet for what the classes say: a rule there would win over them.
    expect(made.css).not.toContain(".lh-id-one:hover:not(:disabled) {");
  });

  it("keeps a control without a disabled look from answering the pointer once disabled", () => {
    const control = classes(read(page(["hover"], "Default", "button")).parsed.querySelector(".lh-id-one")!);
    expect(control).toContain("not-disabled:hover:bg-[rgb(80,0,0)]");
    const link = classes(read(page(["hover"], "Default", "link")).parsed.querySelector(".lh-id-one")!);
    expect(link).toContain("not-aria-disabled:hover:bg-[rgb(80,0,0)]");
  });

  it("writes a layer with values per width into the style sheet", () => {
    const made = read(widthCase());
    expect(classes(made.parsed.querySelector(".lh-id-one")!).filter((name) => /(hover|focus-visible):/.test(name))).toEqual([]);
    expect(made.css).toContain(".lh-id-one:hover:not(:disabled) {");
    expect(made.css).toContain("@media (hover: hover) and (0px <= width < 768px) {");
  });
});

describe("the React export of a control with looks", () => {
  it("writes the rules of the states over the styles of the elements, in the file and in the project", () => {
    const document = page(STATES, "Default", "button");
    const single = exportReact(document, { format: "react" }).files.map((file) => file.content).join("\n");
    const project = exportReactProject(document).files.find((file) => file.path === "src/styles.css")!.content;
    for (const css of [single, project]) {
      expect(css).toContain(".lh-id-one:hover:not(:disabled) {");
      expect(css).toMatch(/\.lh-id-one:active:not\(:disabled\) \{[^}]*background-color: rgb\(160,0,0\) !important;/);
    }
  });
});

describe("private layers in a look", () => {
  const PICTURE = "b".repeat(64);
  /** Hover holds a private layer with words and a picture; the pressed member is private as a whole. */
  const make = (value: string, fill: number, more: Node[] = [], root: Partial<Node> = {}): Component => {
    const id = value.toLowerCase();
    return {
      id: parseId(id), name: value === "Down" ? "SECRET member" : value, root_node_id: parseId(`${id}-root`), overrides_whitelist: [],
      nodes: [node(`${id}-root`, null, more.filter((item) => item.parent_id?.value === `${id}-root`).map((item) => item.id.value), { name: "Root", semantic_role: "button", paint: { kind: "solid", r: fill, g: 0, b: 0, a: 255 }, ...root }), ...more],
    };
  };
  const secret = node("hover-secret", "hover-root", ["hover-words"], { name: "SECRET layer", semantic_role: "private", asset_ref: PICTURE, kind: "image" });
  const words = node("hover-words", "hover-secret", [], { kind: "text", name: "SECRET name", text: { characters: "SECRET words", font_size: 14, font_id: PINNED_FONT_ID } });
  const down = node("down-words", "down-root", [], { kind: "text", name: "SECRET label", text: { characters: "SECRET pressed", font_size: 14, font_id: PINNED_FONT_ID } });
  const stored = screen(
    [make("Default", 10), make("Hover", 20, [secret, words]), make("Down", 30, [down], { semantic_role: "private" })],
    ["Default", "Hover", "Down"],
    { hover: "Hover", pressed: "Down" },
  );
  const document = withoutPrivateLayers(stored).document;
  const results = [exportHtml(document, { format: "html" }), exportReact(document, { format: "react" }), exportTailwind(document)];
  const project = exportReactProject(document);
  const all = JSON.stringify([...results.map((result) => [result.files, result.provenance, result.diagnostics]), project.files, project.diagnostics]);

  it("puts nothing of them in any file, rule, name, remark or list of pictures", () => {
    // With the private layers left in, the same search finds them: it can see what it says is absent.
    const kept = JSON.stringify([exportHtml(stored, { format: "html" }).files, exportHtml(stored, { format: "html" }).provenance]);
    expect(kept).toContain("SECRET words");
    expect(kept).toContain("SECRET pressed");
    expect(kept).toContain(PICTURE);
    expect(all).not.toContain("SECRET");
    expect(all).not.toContain(PICTURE);
  });

  it("keeps the other looks of the set", () => {
    const html = results[0]!.files.map((file) => file.content).join("\n");
    expect(html).toContain(".lh-id-one:hover:not(:disabled) {");
    expect(html).not.toContain(".lh-id-one:active");
  });
});

describe("what only a look uses", () => {
  const PICTURE = "c".repeat(64);
  const stops = (r: number) => [{ id: "s1", offset: 0, color: { r, g: 0, b: 0, a: 255 } }, { id: "s2", offset: 1, color: { r: 0, g: 0, b: r, a: 255 } }];
  const turning = (r: number) => ({ fills: [{ id: "f", visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "gradient" as const, gradient: { kind: "angular" as const, cx: 0.5, cy: 0.5, rotation: 0, stops: stops(r) } } }] });
  const make = (value: string, r: number, font: string, extra: boolean): Component => {
    const id = value.toLowerCase();
    return {
      id: parseId(id), name: value, root_node_id: parseId(`${id}-root`), overrides_whitelist: [],
      nodes: [
        node(`${id}-root`, null, [`${id}-label`, ...(extra ? [`${id}-photo`] : [])], { name: "Root", semantic_role: "button", surface: turning(r) }),
        node(`${id}-label`, `${id}-root`, [], { kind: "text", name: "Label", text: { characters: "Buy", font_size: 14, font_id: font } }),
        ...(extra ? [node(`${id}-photo`, `${id}-root`, [], { kind: "image", name: "Photo", asset_ref: PICTURE })] : []),
      ],
    };
  };
  const document = screen([make("Default", 200, PINNED_FONT_ID, false), make("Hover", 90, "inter-bold-4.0", true)], ["Default", "Hover"], { hover: "Hover" });

  it("is in the list of fonts, and a picture in the list of pictures", () => {
    expect(exportFaces(document).map((face) => face.id)).toEqual([PINNED_FONT_ID, "inter-bold-4.0"]);
    for (const result of [exportHtml(document, { format: "html" }), exportReact(document, { format: "react" }), exportTailwind(document)]) {
      expect(result.provenance.map((item) => item.assetRef), result.format).toContain(PICTURE);
    }
  });

  it("has a picture of its own for an angular gradient that the look at rest does not draw", () => {
    const targets = angularRasterTargets(document);
    expect(targets).toHaveLength(2);
    expect(new Set(targets.map((target) => target.path)).size).toBe(2);
    const rasterFills = Object.fromEntries(targets.map((target) => [target.key, { path: target.path, width: target.width, height: target.height }]));
    for (const result of [exportHtml(document, { format: "html", rasterFills }), exportReact(document, { format: "react", rasterFills })]) {
      const all = result.files.map((file) => file.content).join("\n");
      for (const target of targets) expect(all, `${result.format} ${target.path}`).toContain(target.path);
    }
  });
});

describe("the website for different widths", () => {
  it("draws the looks on every screen", () => {
    const source = page(STATES, "Default", "button");
    const [first] = source.manifest.pages;
    const frame = (id: string, width: number, inside: string): Node =>
      node(id, null, [inside], { name: `Home / ${id}`, geometry: { x: width, y: 0, width, height: 200, rotation: 0 } });
    const one = first!.nodes.find((item) => item.id.value === "one")!;
    const placed = (id: string, parent: string): Node => ({ ...one, id: parseId(id), parent_id: parseId(parent) });
    const document: Document = {
      ...source,
      manifest: { ...source.manifest, pages: [{ ...first!, nodes: [frame("Phone", 390, "one"), placed("one", "Phone"), frame("Desk", 1440, "two"), placed("two", "Desk")], ordered_root_ids: [parseId("Phone"), parseId("Desk")] }] },
    };
    const site = exportFittedWebsite(document, { format: "html" })!;
    const css = site.files.filter((file) => file.path.endsWith(".css")).map((file) => file.content).join("\n");
    // Both controls are matched by a hover rule, under their own name or the one the copies share.
    const element = (id: string) => new DOMParser().parseFromString(site.files.find((file) => file.path.endsWith(".html"))!.content, "text/html").querySelector(`.lh-id-${id}`)!;
    for (const id of ["one", "two"]) {
      const names = [...element(id).classList].filter((name) => name === `lh-id-${id}` || name.startsWith("lh-s"));
      expect(names.some((name) => css.includes(`.${name}:hover:not(:disabled) {`)), id).toBe(true);
    }
  });
});

describe("a design of two pages", () => {
  const source = page(STATES, "Default", "button");
  const [first] = source.manifest.pages;
  const one = first!.nodes.find((item) => item.id.value === "one")!;
  const document: Document = {
    ...source,
    manifest: { ...source.manifest, pages: [first!, { ...first!, id: parseId("pg2"), name: "Second", ordered_root_ids: [parseId("two")], nodes: [{ ...one, id: parseId("two") }] }] },
  };

  it("gives every page the rules of its own controls", () => {
    const { files } = exportHtml(document, { format: "html" });
    const sheet = (path: string) => files.find((file) => file.path === path)!.content;
    expect(sheet("index.css")).toContain(".lh-id-one:hover:not(:disabled) {");
    expect(sheet("index.css")).not.toContain(".lh-id-two");
    const second = files.find((file) => file.path.endsWith(".css") && file.path !== "index.css")!.content;
    expect(second).toContain(".lh-id-two:hover:not(:disabled) {");
    expect(second).not.toContain(".lh-id-one");
    for (const result of [exportReact(document, { format: "react" }), exportTailwind(document)]) {
      const all = result.files.map((file) => file.content).join("\n");
      for (const id of ["one", "two"]) expect(all, result.format).toContain(`lh-id-${id}__`);
    }
  });
});

describe("copies of one member", () => {
  const copies = (count: number): Document => {
    const source = page(STATES, "Default", "button");
    const [first] = source.manifest.pages;
    const one = first!.nodes.find((item) => item.id.value === "one")!;
    const nodes = Array.from({ length: count }, (_, at): Node => ({ ...one, id: parseId(`copy${at}`) }));
    return { ...source, manifest: { ...source.manifest, pages: [{ ...first!, nodes, ordered_root_ids: nodes.map((item) => item.id) }] } };
  };
  const stateRules = (css: string) => rulesOf(css).filter((rule) => /:(hover|focus-visible|active|disabled)/.test(rule.selector)).length;

  it("share the rules of their looks, so a page does not grow with a rule for every copy", () => {
    const one = load(copies(1));
    const many = load(copies(20));
    expect(stateRules(many.css)).toBe(stateRules(one.css));
    for (const format of [exportReact(copies(20), { format: "react" }), exportTailwind(copies(20))]) {
      const css = format.files.filter((file) => file.path.endsWith(".css")).map((file) => file.content).join("\n");
      expect(css.match(/:active:not/g)!.length, format.format).toBeLessThan(20);
    }
  });

  it("each still answers on its own", () => {
    const many = load(copies(3));
    const [a, b] = [...many.parsed.querySelectorAll("button")];
    b!.setAttribute("data-h", "");
    const fill = (element: Element) => styleOf(element, many.rules, 1000).get("background-color") ?? styleOf(element, many.rules, 1000).get("background");
    expect(fill(a!)).toBe("rgb(40,0,0)");
    expect(fill(b!)).toBe("rgb(80,0,0)");
    const words = (element: Element) => [...element.querySelectorAll(".lh__w")].filter((item) => styleOf(item, many.rules, 1000).get("display") !== "none").map((item) => item.textContent);
    expect([words(a!), words(b!)]).toEqual([["Words Default"], ["Words Hover"]]);
  });
});
