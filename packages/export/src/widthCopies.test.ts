// `components.width-variant.1` in the exports: one set of elements where only styles differ, two copies with
// one of them shown where more differs.
import { describe, expect, it } from "vitest";
import { fromJson, type Document } from "@layouthero/core";
import { readFileSync } from "node:fs";
import { exportHtml, exportReact, exportTailwind, exportFittedWebsite, type ExportResult } from "./index";

const cases = JSON.parse(readFileSync(new URL("../../core/src/__fixtures__/width-variant-cases.json", import.meta.url), "utf8")) as {
  drawn: { document: Raw }[];
};

interface RawNode { id: string; kind: string; size_mode: string[]; geometry: { width: number; height: number }; paint: unknown; semantic_role: string | null; children: string[]; parent_id: string | null; overrides: Record<string, unknown>; text?: { characters: string } }
interface Raw {
  manifest: { pages: { nodes: RawNode[] }[]; required_features: string[] };
  components: { id: string; nodes: RawNode[]; properties?: unknown[] }[];
  component_sets: Record<string, unknown>[];
}

/** A frame that fills the window, with one button. */
function page(change: (raw: Raw) => void = () => {}, fill = true): Document {
  const raw = structuredClone(cases.drawn[0]!.document);
  const nodes = raw.manifest.pages[0]!.nodes;
  const frame = nodes.find((node) => node.id === "frame")!;
  frame.children = ["plain"];
  if (fill) frame.size_mode = ["fill", "fixed"];
  raw.manifest.pages[0]!.nodes = [frame, { ...nodes.find((node) => node.id === "plain")!, overrides: {} }];
  change(raw);
  return fromJson(JSON.stringify(raw));
}

const other = { solid: { r: 200, g: 30, b: 30, a: 255 } };
/** The Phone variant differs in colour and size only. */
const stylesOnly = (raw: Raw) => {
  raw.components[1]!.nodes[0]!.paint = other;
};
const otherWords = (raw: Raw) => {
  raw.components[1]!.nodes[1]!.text!.characters = "Buy";
};

const file = (result: ExportResult, end: string) => String(result.files.find((item) => item.path.endsWith(end))!.content);
const media = (css: string) => css.slice(css.indexOf("@media (150px <= width < 600px)")).split("\n@media")[0]!;
const ids = (html: string) => [...html.matchAll(/\sid="([^"]*)"/g)].map((found) => found[1]!);

describe("width variants in the exports", () => {
  it("writes one button and media rules where only styles differ", () => {
    const html = file(exportHtml(page(stylesOnly), { format: "html" }), "index.html");
    expect(html).not.toContain("plain-at-phone");
    const rules = media(html);
    expect(rules).toMatch(/\.lh-plain \{[^}]*width: 100px;[^}]*\}/);
    expect(rules).toContain("rgb(200,30,30)");
  });

  it("writes both buttons where the words differ, and shows one", () => {
    const html = file(exportHtml(page(otherWords), { format: "html" }), "index.html");
    expect(html).toContain("Button");
    expect(html).toContain("Buy");
    const rules = media(html);
    // The usual copy goes away in the range and the other one comes.
    expect(rules).toMatch(/\.lh-plain \{[^}]*display: none;[^}]*\}/);
    expect(rules).toMatch(/\.lh-plain-at-phone \{[^}]*display: /);
    expect(new Set(ids(html)).size).toBe(ids(html).length);
  });

  it("gives every id and every reference of the second copy the range", () => {
    const vector = (raw: Raw) => {
      otherWords(raw);
      for (const component of raw.components.slice(0, 2)) {
        const root = component.nodes[0]!;
        (root as unknown as { surface: unknown }).surface = { shadows: [], fills: [] };
      }
    };
    const html = file(exportHtml(page(vector), { format: "html" }), "index.html");
    const used = ids(html);
    expect(new Set(used).size).toBe(used.length);
    for (const reference of html.matchAll(/url\(#([^)]*)\)/g)) expect(used).toContain(reference[1]);
  });

  it("does not give the second copy the class of a layer of the document", () => {
    const taken = (raw: Raw) => {
      otherWords(raw);
      const nodes = raw.manifest.pages[0]!.nodes;
      const twin = { ...structuredClone(nodes[1]!), id: "plain-at-phone", kind: "rect", component_ref: null, overrides: {} } as RawNode;
      nodes[0]!.children.push(twin.id);
      nodes.push(twin);
    };
    const html = file(exportHtml(page(taken), { format: "html" }), "index.html");
    const classes = [...html.matchAll(/<div class="[^"]*\s(lh-plain-at-phone[^" ]*)"/g)].map((found) => found[1]);
    expect(classes.length).toBe(2);
    expect(new Set(classes).size).toBe(2);
  });

  it.each([["the usual variant", 0], ["the variant of a range", 1]])("gives a place its id where only %s links to it", (_name, component) => {
    const linked = (raw: Raw) => {
      otherWords(raw);
      const nodes = raw.manifest.pages[0]!.nodes;
      nodes[0]!.children.push("goal");
      nodes.push({ ...structuredClone(nodes[1]!), id: "goal", name: "Prices", kind: "rect", component_ref: null, overrides: {} } as unknown as RawNode);
      (raw.components[component]!.nodes[1]! as unknown as { link: unknown }).link = { to: "node:goal" };
      raw.manifest.required_features.push("links.site.1");
      raw.manifest.required_features.sort();
    };
    for (const html of [
      file(exportHtml(page(linked), { format: "html" }), "index.html"),
      exportFittedWebsite(page(linked, false), { format: "html" })!.files.find((item) => item.path.endsWith(".html"))!.content,
    ]) {
      const address = /href="#([^"]+)"/.exec(html)?.[1];
      expect(address).toBeDefined();
      expect(ids(html)).toContain(address);
    }
  });

  it("writes both copies in React and Tailwind", () => {
    const react = exportReact(page(otherWords), { format: "react" }).files.map((item) => String(item.content)).join("\n");
    expect(react).toContain("lh-id-plain-at-phone");
    const tailwind = exportTailwind(page(otherWords)).files.map((item) => String(item.content)).join("\n");
    expect(tailwind).toContain("Buy");
    expect(tailwind).toContain("Button");
  });

  it("says that a frame of one width keeps the usual variant", () => {
    const result = exportHtml(page(otherWords, false), { format: "html" });
    expect(file(result, "index.html")).not.toContain("Buy");
    expect(result.diagnostics.map((item) => item.ruleId)).toContain("WIDTH_OVERRIDES_ROOT_NOT_FILL");
  });

  it("makes a frame of one width follow the window in the website for different widths", () => {
    const site = exportFittedWebsite(page(otherWords, false), { format: "html" });
    expect(site!.screens.length).toBe(1);
    const html = site!.files.find((item) => item.path.endsWith(".html"))!.content;
    expect(html).toContain("Buy");
    expect(site!.files.map((item) => item.content).join("\n")).toContain("@media (150px <= width < 600px)");
  });

  it("gives each copy of a control the looks of its own variant", () => {
    const control = (raw: Raw) => {
      const hover = (id: string, paint: unknown) => {
        const copy = JSON.parse(JSON.stringify(raw.components.find((item) => item.id === id)).replaceAll(`${id}-`, `${id}h-`)) as Raw["components"][number];
        copy.id = `${id}h`;
        copy.nodes[0]!.paint = paint;
        return copy;
      };
      for (const component of raw.components.slice(0, 2)) component.nodes[0]!.semantic_role = "button";
      raw.components.push(hover("bd", { solid: { r: 1, g: 2, b: 3, a: 255 } }), hover("bp", { solid: { r: 4, g: 5, b: 6, a: 255 } }));
      for (const component of raw.components.slice(-2)) component.nodes[0]!.semantic_role = "button";
      raw.component_sets = [{
        id: "buttons", name: "Button", width_axis: "Size",
        axes: [{ name: "Size", values: ["Desktop", "Phone"] }, { name: "State", values: ["Default", "Hover"], states: { hover: "Hover" } }],
        members: [
          { component_id: "bd", values: ["Desktop", "Default"] }, { component_id: "bp", values: ["Phone", "Default"] },
          { component_id: "bdh", values: ["Desktop", "Hover"] }, { component_id: "bph", values: ["Phone", "Hover"] },
        ],
      }];
      raw.manifest.required_features.push("components.states.1");
      raw.manifest.required_features.sort();
    };
    const html = file(exportHtml(page(control), { format: "html" }), "index.html");
    expect(html).toContain("plain-at-phone");
    expect(html).toMatch(/\.lh-id-plain-at-phone:hover[^{]*\{[^}]*rgb\(4,5,6\)/);
    expect(html).toMatch(/\.lh-id-plain:hover[^{]*\{[^}]*rgb\(1,2,3\)/);
  });
});
