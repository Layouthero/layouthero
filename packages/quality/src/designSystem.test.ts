// V5-F11, release 0.4.11 (E146, C102, E147): values not taken from a variable, what is foreign, and the fix.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  bundledFace,
  componentLayersFrom,
  effectiveArtworkTheme,
  parseId,
  projectFaceOfId,
  resolveNodeCorners,
  resolveNodeLayout,
  resolveNodePaint,
  resolveNodeTypography,
  type Document,
  type Node,
  type Operation,
} from "@layouthero/core";
import { RED, BLUE, apply, colorDocument, layer } from "../../core/src/colorChange.fixture";
import { designValues, foreignValues, planLinkValues, type DesignValue } from "./designSystem";
import { auditDocument } from "./index";

const id = parseId;
const WHITE = { r: 255, g: 255, b: 255, a: 255 };
const solid = (color: typeof RED) => ({ kind: "solid" as const, ...color });
const create = (node: Node): Operation => ({ kind: "CreateNode", page_id: id("page-1"), node });
const token = (name: string, kind: "color" | "spacing" | "radius" | "typography", value: unknown, modes?: { light?: unknown; dark?: unknown }): Operation => ({
  kind: "CreateToken",
  token: { id: id(name), name, kind: { kind }, value, alias: null, ...(modes ? { modes } : {}) },
});
const nodes = (document: Document) => [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)];
const value = (document: Document, key: string): DesignValue => {
  const found = designValues(document).values.find((entry) => entry.key === key);
  if (!found) throw new Error(`no ${key} in ${designValues(document).values.map((entry) => entry.key).join(", ")}`);
  return found;
};
/** `colorDocument` with its one bound layer unbound and no tokens: stripping the tokens alone leaves a dangling binding. */
const withoutTokens = (document: Document): Document => ({ ...apply(document, { kind: "UpdateNode", id: id("bound"), patch: { token_bindings: null } }), tokens: [] });
/** The layer and property of each place, and why it is left when it is. */
const places = (entry: DesignValue) => entry.places.map((place) => `${place.nodeName}.${place.property}${place.left ? `:${place.left}` : ""}`).sort();
/** A page with `count` frames of 20 layers and a component made from each. */
function madeFromPage(count: number): Document {
  const base = colorDocument();
  const pageNodes: Node[] = [];
  for (let c = 0; c < count; c += 1) {
    const root = layer(`root-${c}`, { kind: "frame", paint: solid(RED) });
    root.children = Array.from({ length: 19 }, (_, i) => id(`root-${c}-child-${i}`));
    pageNodes.push(root);
    for (let i = 0; i < 19; i += 1) {
      pageNodes.push(layer(`root-${c}-child-${i}`, { parent_id: id(`root-${c}`), paint: solid(RED) }));
    }
  }
  const page = { ...base.manifest.pages[0]!, nodes: [...base.manifest.pages[0]!.nodes, ...pageNodes], ordered_root_ids: [...base.manifest.pages[0]!.ordered_root_ids, ...pageNodes.filter((node) => node.parent_id === null).map((node) => node.id)] };
  const components = pageNodes.filter((node) => node.parent_id === null).map((root, index) => {
    const nodes = componentLayersFrom(`cmp-${index}`, page, root);
    return { id: id(`cmp-${index}`), name: `cmp-${index}`, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [] };
  });
  return { ...base, manifest: { ...base.manifest, pages: [page, ...base.manifest.pages.slice(1)] }, components: [...base.components, ...components] };
}

/** What every layer is drawn with in the current mode. */
const picture = (document: Document) => {
  const theme = effectiveArtworkTheme(document);
  // A text style from a variable and the same face written on the layer draw alike, so both are read as one tuple.
  const typographyOf = (node: Node) => {
    const style = resolveNodeTypography(document, node, theme);
    if (style) return [style.font_family, style.font_size, style.line_height ?? null, style.font_weight, style.letter_spacing ?? 0];
    if (!node.text) return null;
    const face = bundledFace(node.text.font_id) ?? projectFaceOfId(document.fonts, node.text.font_id);
    return [face?.family ?? node.text.font_id, node.text.font_size, node.text.line_height ?? null, face?.weight ?? 400, node.text.letter_spacing ?? 0];
  };
  return nodes(document).map((node) => [
    node.id.value,
    resolveNodePaint(document, node, theme),
    resolveNodeLayout(document, node, theme),
    resolveNodeCorners(document, node, theme) ?? node.surface?.corners ?? null,
    node.kind === "text" ? typographyOf(node) : null,
  ]);
};
const link = (document: Document, ...picks: Parameters<typeof planLinkValues>[1]) => {
  const plan = planLinkValues(document, picks);
  const store = new DocumentStore({ document });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
  if (!result.ok) throw new Error(result.error.message);
  return { plan, store, after: store.getDocument() };
};

const RED_KEY = "color:#c81e28";

describe("colors not taken from a variable (E146)", () => {
  it("is one finding for one value, with its places and what stops the others", () => {
    const red = value(colorDocument(), RED_KEY);
    expect(red.label).toBe("#C81E28");
    expect(places(red)).toEqual([
      // A source layer and the layer of its component are one place.
      "Badge Instance.fill:instance",
      "Badge Instance.text_run:instance",
      "badge.fill",
      "badge.fill:no_binding",
      "deep.fill:no_binding",
      "deep.fill:no_binding",
      "deep.gradient_stop:no_binding",
      "edged.gradient_stop:no_binding",
      "edged.shadow:no_binding",
      "edged.stroke:no_binding",
      "headline.fill",
      "headline.text_run:no_binding",
      "hidden.fill",
      "plain.fill",
      "safe.fill:locked",
      "seal.fill:locked",
      "secret.fill:private",
    ]);
    // "bound" already follows a variable, the canvas of a page is not part of the design.
    expect(red.matches).toEqual([{ id: "t-brand", name: "Brand", differsIn: "dark" }, { id: "t-alias", name: "Alias", differsIn: "dark" }]);
  });

  it("looks only for kinds the file has variables of", () => {
    expect(designValues(withoutTokens(colorDocument())).values).toEqual([]);
    expect(designValues(colorDocument()).values.every((entry) => entry.kind === "color")).toBe(true);
  });

  it("does not read a layer that is excluded, and counts its places", () => {
    const found = designValues(colorDocument(), { excluded: new Set(["plain", "secret"]) });
    const red = found.values.find((entry) => entry.key === RED_KEY)!;
    expect(places(red).filter((place) => /^(plain|secret)\./.test(place))).toEqual([]);
    expect(found.withheld).toBe(2);
  });
});

describe("linking values (E147)", () => {
  it("binds every place it can in one batch, keeps the picture and names what stays", () => {
    const document = colorDocument();
    const { plan, store, after } = link(document, { key: RED_KEY, tokenId: "t-brand", acceptModeDifference: true });
    expect(plan.refused).toEqual([]);
    expect(plan.linked).toBe(4);
    expect(plan.left.map((place) => place.left)).toContain("locked");
    expect(picture(after)).toEqual(picture(document));
    for (const name of ["plain", "headline", "hidden", "badge"]) {
      expect(after.manifest.pages[0]!.nodes.find((node) => node.name === name)!.token_bindings?.fill?.value, name).toBe("t-brand");
    }
    // The component is bound with its source, so its instances follow the variable too.
    expect(after.components.find((component) => component.name === "Badge")!.nodes[0]!.token_bindings?.fill?.value).toBe("t-brand");
    expect(after.manifest.revision).toBe(document.manifest.revision + 1);
    store.undo();
    expect(picture(store.getDocument())).toEqual(picture(document));
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.name === "plain")!.token_bindings ?? null).toBeNull();
  });

  it("does not bind where the picture would differ in the other mode, unless that is accepted", () => {
    const plan = planLinkValues(colorDocument(), [{ key: RED_KEY, tokenId: "t-brand" }]);
    expect(plan.operations).toEqual([]);
    expect(plan.refused).toEqual([{ key: RED_KEY, reason: "differs_in_mode" }]);
  });

  it("takes the only variable with the value by itself, and asks when there are several or none", () => {
    const one = apply(withoutTokens(colorDocument()), token("Primary", "color", RED));
    expect(link(one, { key: RED_KEY }).plan.linked).toBeGreaterThan(0);
    expect(planLinkValues(colorDocument(), [{ key: RED_KEY }]).refused).toEqual([{ key: RED_KEY, reason: "several" }]);
    const none = apply(withoutTokens(colorDocument()), token("Other", "color", WHITE));
    expect(planLinkValues(none, [{ key: RED_KEY }]).refused).toEqual([{ key: RED_KEY, reason: "no_variable" }]);
    const made = link(none, { key: RED_KEY, createName: "Accent" });
    expect(made.after.tokens.find((item) => item.name === "Accent")!.value).toEqual(RED);
    expect(picture(made.after).map((entry) => entry[1])).toEqual(picture(none).map((entry) => entry[1]));
  });

  it("never binds to a variable with another value", () => {
    const document = apply(colorDocument(), token("Cool", "color", BLUE));
    const plan = planLinkValues(document, [{ key: RED_KEY, tokenId: "Cool", acceptModeDifference: true }, { key: "color:#000001" }]);
    expect(plan.operations).toEqual([]);
    expect(plan.refused.map((entry) => entry.reason)).toEqual(["not_this_value", "unknown_value"]);
  });
});

describe("gaps, padding, corners and text styles", () => {
  const row = (gap: number, padding: [number, number, number, number]) => ({ kind: "row" as const, gap, padding: { top: padding[0], right: padding[1], bottom: padding[2], left: padding[3] }, align: "start" as const });
  const corners = (radii: [number, number, number, number]) => ({ corners: { radii, smooth: 0, proportion_lock: false } });
  const words = (extra: Record<string, unknown> = {}) => ({ characters: "Words", font_size: 16, font_id: "inter-regular-4.0", ...extra });
  const BODY = { font_family: "Inter", font_size: 16, line_height: 24, font_weight: 400 };

  function scale(): Document {
    // Dropping the components leaves the instance of Badge dangling, so its page node goes too.
    const base = withoutTokens(colorDocument());
    const page = base.manifest.pages[0]!;
    const kept = page.nodes.filter((node) => node.id.value !== "inst");
    return apply(
      { ...base, components: [], manifest: { ...base.manifest, pages: [{ ...page, nodes: kept, ordered_root_ids: page.ordered_root_ids.filter((root) => kept.some((node) => node.id.value === root.value)) }, ...base.manifest.pages.slice(1)] } },
      token("Space", "spacing", 16),
      token("Round", "radius", 8),
      token("Body", "typography", BODY),
      create(layer("even", { kind: "frame", layout: row(16, [16, 16, 16, 16]) })),
      create(layer("uneven", { kind: "frame", layout: row(4, [16, 8, 16, 8]) })),
      create(layer("round", { surface: corners([8, 8, 8, 8]) as never })),
      create(layer("tab", { surface: corners([8, 8, 0, 0]) as never })),
      create(layer("exact", { kind: "text", paint: solid(RED), text: words({ line_height: 24 }) as never })),
      create(layer("natural", { kind: "text", paint: solid(RED), text: words() as never })),
    );
  }

  it("reports each value once, and binds only where the variable gives the same drawing", () => {
    const document = scale();
    expect(places(value(document, "spacing:16"))).toEqual(["even.gap", "even.padding", "uneven.padding:no_binding"]);
    expect(places(value(document, "spacing:8"))).toEqual(["uneven.padding:no_binding"]);
    expect(places(value(document, "radius:8"))).toEqual(["round.radius", "tab.radius:no_binding"]);
    expect(value(document, "text:inter-regular-4.0/16/24/0").matches.map((match) => match.name)).toEqual(["Body"]);
    // Without a line height of its own the face's is used, which no text style names.
    expect(value(document, "text:inter-regular-4.0/16/auto/0").matches).toEqual([]);
    const { plan, after } = link(document, { key: "spacing:16" }, { key: "radius:8" }, { key: "text:inter-regular-4.0/16/24/0" });
    expect(plan.linked).toBe(4);
    expect(picture(after)).toEqual(picture(document));
  });
});

describe("how far each token reaches (scopes)", () => {
  const stroke = (name: string): Operation => ({
    kind: "CreateToken",
    token: { id: id(name), name, kind: { kind: "color" }, value: RED, alias: null, scopes: ["stroke"] },
  });
  const fills = (first: Operation, ...more: Operation[]) => apply(withoutTokens(colorDocument()), first, ...more,
    create(layer("plain-a", { paint: solid(RED) })), create(layer("plain-b", { paint: solid(RED) })));

  it("says that a place stays where no token with its value may be used there", () => {
    const entry = value(fills(stroke("Border")), RED_KEY);
    const free = entry.places.filter((place) => place.property === "fill" && place.left !== "locked");
    expect(free.length).toBeGreaterThan(0);
    expect(free.filter((place) => !place.left)).toEqual([]);
    expect(free.map((place) => place.left)).toContain("scope");
  });

  it("counts for each token the places it can be bound to, when it reaches fewer than the others", () => {
    const document = fills(stroke("Border"), token("Primary", "color", RED));
    const entry = value(document, RED_KEY);
    const free = entry.places.filter((place) => !place.left).length;
    expect(free).toBeGreaterThan(0);
    expect(entry.matches.map((match) => [match.name, match.reach])).toEqual([["Border", 0], ["Primary", undefined]]);
    expect(planLinkValues(document, [{ key: RED_KEY, tokenId: "Primary" }]).linked).toBe(free);
  });
});

describe("a value no token can hold", () => {
  it("says that a text style with an automatic line height needs a set one, and only that one", () => {
    const words = (more: object) => ({ characters: "Words", font_size: 16, font_id: "inter-regular-4.0", ...more });
    const document = apply(colorDocument(), token("Body", "typography", { font_family: "Inter", font_size: 12, line_height: 16, font_weight: 400 }),
      create(layer("automatic", { kind: "text", paint: solid(RED), text: words({}) as never })),
      create(layer("set", { kind: "text", paint: solid(RED), text: words({ line_height: 24 }) as never })),
      create(layer("unknown", { kind: "text", paint: solid(RED), text: { characters: "Words", font_size: 16, line_height: 24, font_id: "gone-1.0" } as never })));
    expect(value(document, "text:inter-regular-4.0/16/auto/0").noToken).toBe("line_height");
    expect(value(document, "text:inter-regular-4.0/16/24/0").noToken).toBeUndefined();
    expect(value(document, "text:gone-1.0/16/24/0").noToken).toBe("font");
    expect(value(document, RED_KEY).noToken).toBeUndefined();
  });
});

describe("what is foreign (C102)", () => {
  it("names a font no text style has, components that are the same twice, and what a pinned release lacks", () => {
    const document = apply(
      colorDocument(),
      token("Body", "typography", { font_family: "Inter", font_size: 16, line_height: 24, font_weight: 400 }),
      create(layer("foreign", { kind: "text", paint: solid(RED), text: { characters: "Words", font_size: 16, font_id: "amiri-regular-1.001" } as never })),
      create(layer("twin-a", { kind: "frame", paint: solid(BLUE) })),
      create(layer("twin-b", { kind: "frame", paint: solid(BLUE) })),
    );
    const page = document.manifest.pages[0]!;
    const component = (name: string): Operation => {
      const source = page.nodes.find((node) => node.name === name)!;
      const root = { ...source, id: id(`tpl-${name}`), name: "root" };
      // The component id must differ from its source page node's id, or CreateComponent refuses it as a duplicate.
      return { kind: "CreateComponent", component: { id: id(`${name}-cmp`), name, root_node_id: root.id, nodes: [root], overrides_whitelist: [] } };
    };
    const found = foreignValues(apply(document, component("twin-a"), component("twin-b")));
    expect(found.fonts.map((font) => [font.family, font.places.map((place) => place.nodeName)])).toEqual([["Amiri", ["foreign"]]]);
    expect(found.duplicates.map((group) => group.names.sort())).toEqual([["twin-a", "twin-b"]]);
    expect(found.notReleased).toEqual([]);
    const badge = document.components.find((item) => item.name === "Badge")!;
    const pinned = { ...document, library: { releases: [{ version: "1.0.0", content_hash: "h", manifest: { version: "1.0.0", content_hash: "h", components: [], contract_changes: [] }, components: [] }], pin: "1.0.0" } } as Document;
    expect(foreignValues(pinned).notReleased.map((item) => item.name)).toEqual([badge.name]);
  });
});

describe("sourced templates", () => {
  const BLUE = { r: 10, g: 60, b: 220, a: 255 };
  const shadow = (name: string, color: typeof RED) => ({ id: name, visible: true, kind: "outer" as const, blur: 4, spread: 0, offset_x: 0, offset_y: 2, color });
  const makeComponent = (document: Document, name: string, sourceId: string): Document => {
    const page = document.manifest.pages[0]!;
    const source = page.nodes.find((node) => node.id.value === sourceId)!;
    const nodes = componentLayersFrom(name, page, source);
    return apply(document, {
      kind: "CreateComponent",
      component: { id: id(name), name, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [] },
    });
  };

  it("lists a template shadow whose color differs from its source", () => {
    let document = apply(
      colorDocument(),
      token("t-blue", "color", BLUE),
      create(layer("shad", { surface: { shadows: [shadow("w1", RED)] } } as never)),
    );
    document = makeComponent(document, "Shad", "shad");
    const template = document.components.find((item) => item.id.value === "Shad")!.nodes[0]!;
    const surface = JSON.parse(JSON.stringify(template.surface)) as { shadows: Array<{ color: typeof RED }> };
    surface.shadows[0]!.color = BLUE;
    document = apply(document, {
      kind: "UpdateComponent",
      id: id("Shad"),
      patch: { node_patches: [{ id: template.id, patch: { surface } as never }] },
    });
    const blue = value(document, "color:#0a3cdc");
    expect(blue.places.map((place) => [place.holderId, place.nodeId, place.property])).toContainEqual(["Shad", "tpl-Shad-shad", "shadow"]);
    const red = value(document, RED_KEY);
    expect(red.places.filter((place) => place.nodeId === "tpl-Shad-shad")).toEqual([]);
  });

  it("lists two equal gradient stops twice for the source and not at all for its template", () => {
    const gradient = { kind: "gradient" as const, gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "s1", offset: 0, color: RED }, { id: "s2", offset: 1, color: RED }] } };
    let document = apply(colorDocument(), create(layer("grad", { surface: { fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: gradient }] } } as never)));
    document = makeComponent(document, "Grad", "grad");
    const red = value(document, RED_KEY);
    expect(red.places.filter((place) => place.holderId === "page-1" && place.nodeId === "grad" && place.property === "gradient_stop")).toHaveLength(2);
    expect(red.places.filter((place) => place.holderId === "Grad" && place.nodeId === "tpl-Grad-grad" && place.property === "gradient_stop")).toEqual([]);
  });

  it("still lists a variant rule with the source's color as no_binding", () => {
    const red = value(colorDocument(), RED_KEY);
    expect(red.places.filter((place) => place.holderId === "Badge" && place.nodeId === "tpl-Badge-badge" && place.property === "fill" && place.left === "no_binding")).toHaveLength(1);
  });
});

describe("published releases", () => {
  it("lists no places from a pinned release", () => {
    const document = colorDocument();
    const released = layer("released", { paint: solid(RED) });
    const pinned = {
      ...document,
      library: {
        releases: [{
          version: "1.0.0",
          content_hash: "h",
          manifest: { version: "1.0.0", content_hash: "h", components: [], contract_changes: [] },
          components: [{ id: id("rel-cmp"), name: "Released", root_node_id: released.id, nodes: [released], overrides_whitelist: [] }],
        }],
        pin: "1.0.0",
      },
    } as Document;
    const red = value(pinned, RED_KEY);
    expect(red.places.some((place) => place.holderId === "1.0.0" || place.nodeId === "released")).toBe(false);
  });
});

describe("in the audit", () => {
  it("says it as information, one finding for each value, and remembers what was accepted", () => {
    const document = colorDocument();
    const issues = auditDocument(document).issues.filter((issue) => issue.ruleId === "VALUE_NOT_LINKED");
    expect(issues.map((issue) => [issue.severity, issue.design!.key])).toContainEqual(["info", RED_KEY]);
    const red = issues.find((issue) => issue.design!.key === RED_KEY)!;
    expect(red.message).toContain("#C81E28");
    expect(red.design!.accepted).toBe(false);
    const marked = apply(document, { kind: "SetQualityReview", ...red.design!.review!, actor: "local-owner", at: "2026-12-26T00:00:00Z" });
    expect(auditDocument(marked).issues.find((issue) => issue.design?.key === RED_KEY)!.design!.accepted).toBe(true);
  });

  it("leaves excluded layers out of the words and the layers of a finding", () => {
    const excluded = new Set(["plain"]);
    const red = auditDocument(colorDocument(), { excluded }).issues.find((issue) => issue.design?.key === RED_KEY)!;
    expect(red.nodeIds!.map((node) => node.value)).not.toContain("plain");
    expect(red.design!.places.map((place) => place.nodeName)).not.toContain("plain");
  });

  it("stays quick with 300 components of 20 layers made from a page", () => {
    const document = madeFromPage(300);
    const start = performance.now();
    designValues(document);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("goes through the page the same number of times for 5 components and for 50", () => {
    const reads = (count: number) => {
      const document = madeFromPage(count);
      const page = document.manifest.pages[0]!;
      let read = 0;
      const layers = page.nodes;
      Object.defineProperty(page, "nodes", { get: () => ((read += 1), layers) });
      expect(designValues(document).values[0]!.places.length).toBeGreaterThanOrEqual(count * 20);
      return read;
    };
    expect(reads(50)).toBe(reads(5));
  });

  it("stays quick with 5,000 layers", () => {
    const base = colorDocument();
    const many = Array.from({ length: 5000 }, (_, index) => layer(`row-${index}`, { paint: solid(RED) }));
    const page = base.manifest.pages[0]!;
    const document = { ...base, manifest: { ...base.manifest, pages: [{ ...page, nodes: [...page.nodes, ...many], ordered_root_ids: [...page.ordered_root_ids, ...many.map((node) => node.id)] }, ...base.manifest.pages.slice(1)] } };
    const start = performance.now();
    designValues(document);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
