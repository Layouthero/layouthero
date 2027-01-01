// A project with one secret, reached by one way at a time. All that belongs to the secret is called by the marker
// word, so whatever tells a model or an agent of it is found by one search, and the way says what was overlooked.
import { FORMAT_VERSION, createLibraryRelease, parseId, type Component, type Document, type Node, type Token } from "./index";

export const MARKER = /zanzibar|#?ab1234|\b171\b|(?<![0-9a-f-])7731(?![0-9a-f-])/i;

type Extra = Record<string, unknown>;
type Way = (add: Trap) => Extra | void;

interface Trap {
  document: Document;
  /** Puts one more layer on the page, beside or inside the board in sight. */
  layer(id: string, extra?: Extra): Node;
  component(id: string, nodes: Node[], extra?: Extra): void;
  token(id: string, extra?: Extra): string;
  color(id: string, extra?: Extra): string;
}

export const trapNode = (id: string, extra: Extra = {}): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 80, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
}) as unknown as Node;

const words = (characters: string) => ({ kind: "text", text: { characters, font_id: "inter-regular-4.0", font_size: 12 } });
const instance = (id: string, extra: Extra = {}) => ({ kind: "instance", component_ref: parseId(id), ...extra });
const solid = (id: string, token?: string) => ({ id, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 0, g: 0, b: 0, a: 255 }, ...(token ? { color_token: token } : {}) } });
const shadow = (id: string, token: string) => ({ id, kind: "outer", visible: true, offset_x: 0, offset_y: 1, blur: 2, spread: 0, color: { r: 0, g: 0, b: 0, a: 255 }, blend: "normal", color_token: token });
const gradient = (id: string, token: string) => ({
  id, visible: true, opacity: 1, blend: "normal",
  paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 1, stops: [{ id: "s0", offset: 0, color: { r: 0, g: 0, b: 0, a: 255 }, color_token: token }, { id: "s1", offset: 1, color: { r: 9, g: 9, b: 9, a: 255 } }] } },
});
const stroke = (id: string, extra: Extra) => ({ id, visible: true, color: { r: 0, g: 0, b: 0, a: 255 }, thickness: 1, align: "inner", cap: "butt", join: "miter", dash: [], ...extra });
/** A component in sight with a private part: `card/{title,secret}`. */
const card = (trap: Trap, secret: Extra = words("Zanzibar inner words"), extra: Extra = {}) => trap.component("card", [
  trapNode("card-root", { kind: "frame", children: [parseId("card-title"), parseId("card-secret")] }),
  trapNode("card-title", { parent_id: parseId("card-root"), ...words("Open title") }),
  trapNode("card-secret", { parent_id: parseId("card-root"), name: "Zanzibar part", semantic_role: "private", ...secret }),
], extra);

/** What the secret layer is made of. A way that returns nothing hides its secret in a part of something in sight. */
export const TRAP_WAYS: Record<string, Way> = {
  "its own words": () => ({ ...words("Zanzibar figure"), name: "Zanzibar line" }),
  "a variable": (trap) => ({ token_bindings: { fill: parseId(trap.color("zanzibar-a")) } }),
  "an alias": (trap) => ({ token_bindings: { fill: parseId(trap.token("zanzibar-b", { alias: parseId(trap.color("zanzibar-a")) })) } }),
  "a theme of a variable": (trap) => ({ token_bindings: { fill: parseId(trap.token("zanzibar-b", { modes: { dark: { alias: trap.color("zanzibar-a") } } })) } }),
  "a mode of a variable": (trap) => {
    trap.document.token_collections = [{ id: parseId("zanzibar-set"), name: "Zanzibar set", modes: [{ id: "day", name: "Zanzibar day" }, { id: "night", name: "Zanzibar night" }] }] as Document["token_collections"];
    return { token_bindings: { fill: parseId(trap.token("zanzibar-b", { collection: parseId("zanzibar-set"), mode_values: { night: { alias: trap.color("zanzibar-a") } } })) } };
  },
  "a stop of a gradient": (trap) => ({ surface: { fills: [gradient("f", trap.color("zanzibar-a"))] } }),
  "the width of a stroke": (trap) => ({ surface: { strokes: [stroke("s", { width_token: trap.token("zanzibar-a", { kind: { kind: "number" }, value: 7731 }) })] } }),
  "a saved style": (trap) => {
    trap.document.styles = [{ id: parseId("zanzibar-look"), name: "Zanzibar look", description: "Zanzibar note", kind: "appearance", fills: [solid("f", trap.color("zanzibar-a"))] }] as unknown as Document["styles"];
    return { style: "zanzibar-look" };
  },
  "a saved effect": (trap) => {
    trap.document.styles = [{ id: parseId("zanzibar-look"), name: "Zanzibar look", kind: "effects", shadows: [shadow("f", trap.color("zanzibar-a"))] }] as unknown as Document["styles"];
    return { effect_style: "zanzibar-look" };
  },
  "a baseline grid": (trap) => ({ kind: "frame", baseline_grid: { offset: 0, step: 8, visible: true, typography_token_id: parseId(trap.token("zanzibar-a", { kind: { kind: "typography" }, value: { font_family: "Zanzibar Sans", font_size: 12, font_weight: 400, line_height: 16 } })) } }),
  "a font": () => ({ ...words("x"), text: { characters: "x", font_id: "Zanzibar Sans", font_size: 12 } }),
  "a picture": () => ({ kind: "image", asset_ref: "zanzibar-picture.png" }),
  "a component": (trap) => {
    trap.component("zanzibar-kit", [trapNode("zanzibar-root", { token_bindings: { fill: parseId(trap.color("zanzibar-a")) } })], { description: "Zanzibar note", keywords: ["Zanzibar"], group: "Zanzibar group" });
    return instance("zanzibar-kit");
  },
  "a component in a component": (trap) => {
    trap.component("zanzibar-inner", [trapNode("zanzibar-leaf", { token_bindings: { fill: parseId(trap.color("zanzibar-a")) } })]);
    trap.component("zanzibar-kit", [trapNode("zanzibar-root", { kind: "frame", children: [parseId("zanzibar-nested")] }), trapNode("zanzibar-nested", { parent_id: parseId("zanzibar-root"), ...instance("zanzibar-inner") })]);
    return instance("zanzibar-kit");
  },
  "a set of components": (trap) => {
    for (const size of ["small", "large"]) trap.component(`zanzibar-${size}`, [trapNode(`zanzibar-${size}-root`)]);
    trap.document.component_sets = [{
      id: parseId("zanzibar-family"), name: "Zanzibar family", axes: [{ name: "Zanzibar size", values: ["zanzibar-s", "zanzibar-l"] }],
      members: [{ component_id: parseId("zanzibar-small"), values: ["zanzibar-s"] }, { component_id: parseId("zanzibar-large"), values: ["zanzibar-l"] }],
    }] as unknown as Document["component_sets"];
    return instance("zanzibar-small");
  },
  "the words of an instance": (trap) => {
    trap.component("kit", [trapNode("kit-root", { kind: "frame", children: [parseId("kit-label")] }), trapNode("kit-label", { parent_id: parseId("kit-root"), ...words("Open") })], { overrides_whitelist: ["kit-label.text.characters", "kit-label.token_bindings.characters", "kit-label.surface.fills", "kit-label.style"] });
    trap.layer("open-instance", instance("kit"));
    return instance("kit", { overrides: { "kit-label.text.characters": "Zanzibar words" } });
  },
  "the variable of an instance": (trap) => {
    TRAP_WAYS["the words of an instance"]!(trap);
    return instance("kit", { overrides: { "kit-label.token_bindings.characters": { token_id: trap.token("zanzibar-a", { kind: { kind: "text" }, value: "Zanzibar words" }) } } });
  },
  "the look of an instance": (trap) => {
    TRAP_WAYS["the words of an instance"]!(trap);
    return instance("kit", { overrides: { "kit-label.surface.fills": [solid("f", trap.color("zanzibar-a"))] } });
  },
  "the variant of an instance": (trap) => {
    trap.component("kit", [trapNode("kit-root")], { variant_axes: [{ name: "tone", values: ["calm", "loud"], default_value: "calm" }], variants: [] });
    trap.layer("open-instance", instance("kit"));
    return instance("kit", { variant_tokens: { tone: trap.token("zanzibar-a", { kind: { kind: "text" }, value: "loud" }) } });
  },
  "a component of a pinned release": (trap) => {
    trap.component("zanzibar-kit", [trapNode("zanzibar-root", { token_bindings: { fill: parseId(trap.color("zanzibar-a")) } })]);
    release(trap, [structuredClone(trap.document.components[0]!)], true);
    trap.document.components[0]!.nodes[0]!.token_bindings = null;
    return instance("zanzibar-kit");
  },
  "a private part": (trap) => { card(trap); trap.layer("open-instance", instance("card")); },
  "the variable of a private part": (trap) => { card(trap, { token_bindings: { fill: parseId(trap.color("zanzibar-a")) } }); trap.layer("open-instance", instance("card")); },
  "what an instance writes to a private part": (trap) => {
    card(trap, undefined, { overrides_whitelist: ["card-secret.text.characters"] });
    trap.layer("open-instance", instance("card", { overrides: { "card-secret.text.characters": "Zanzibar words" } }));
  },
  "the variable an instance gives a private part": (trap) => {
    card(trap, undefined, { overrides_whitelist: ["card-secret.token_bindings.characters"] });
    trap.layer("open-instance", instance("card", { overrides: { "card-secret.token_bindings.characters": { token_id: trap.token("zanzibar-a", { kind: { kind: "text" }, value: "Zanzibar words" }) } } }));
  },
  "a property of a private part": (trap) => {
    card(trap, undefined, { overrides_whitelist: ["card-secret.text.characters"], properties: [{ id: "zanzibar-property", name: "Zanzibar line", type: "text", default: "Zanzibar words", targets: ["card-secret.text.characters"] }] });
    trap.layer("open-instance", instance("card"));
  },
  "a variant that changes a private part": (trap) => {
    card(trap, undefined, {
      variant_axes: [{ name: "tone", values: ["calm", "loud"], default_value: "calm" }],
      variants: [{ combination: { tone: "loud" }, properties: { "card-secret.text.characters": "Zanzibar words", "card-secret.token_bindings.fill": { token_id: trap.color("zanzibar-a") } } }],
    });
    trap.layer("open-instance", instance("card", { variant: { tone: "loud" } }));
  },
  "a part an instance hides": (trap) => {
    trap.component("kit", [trapNode("kit-root", { kind: "frame", children: [parseId("kit-label")] }), trapNode("kit-label", { parent_id: parseId("kit-root"), ...words("Open") })], { overrides_whitelist: ["kit-label.text.characters", "kit-label.visible", "kit-label.token_bindings.fill"] });
    trap.layer("open-instance", instance("kit", { overrides: { "kit-label.visible": false, "kit-label.text.characters": "Zanzibar words", "kit-label.token_bindings.fill": { token_id: trap.color("zanzibar-a") } } }));
  },
  "a part of a pinned release": (trap) => { released(trap, true); },
  "a part of an old release": (trap) => { released(trap, false); },
  "what a screen reader hears": () => ({ ...words("x"), element: { tag: "h1" }, accessibility: { label: "Zanzibar label" } }),
  "the description of a picture": () => ({ kind: "image", asset_ref: null, accessibility: { alt: "Zanzibar picture" } }),
  "what a screen reader hears of a private part": (trap) => {
    card(trap, { ...words("x"), element: { tag: "h2" }, accessibility: { label: "Zanzibar label" } });
    trap.layer("open-instance", instance("card"));
  },
  "an address it links to": () => ({ ...words("x"), link: { to: "https://zanzibar.example/" } }),
  "a link to it": (trap) => {
    const nodes = trap.document.manifest.pages[0]!.nodes;
    nodes.find((node) => node.id.value === "box")!.link = { to: "node:zanzibar-layer" };
    nodes.find((node) => node.id.value === "title")!.text!.runs = [{ start: 0, end: 4, link: "node:zanzibar-layer" }];
    return { kind: "frame", name: "Zanzibar screen" };
  },
  "the social picture of a page": (trap) => {
    trap.document.manifest.pages[0]!.web = { title: "Open page", image: { node_id: parseId("zanzibar-layer") } };
    return { kind: "frame", name: "Zanzibar screen" };
  },
  "a link in Play": (trap) => {
    const page = trap.document.manifest.pages[0]!;
    page.prototype = { links: [{ id: parseId("zanzibar-link"), source_node_id: parseId("box"), trigger: "click", target_frame_id: parseId("zanzibar-layer") }] };
    return { kind: "frame", name: "Zanzibar screen" };
  },
  "a section and a part to export": (trap) => {
    const page = trap.document.manifest.pages[0]!;
    page.sections = [{ id: parseId("zanzibar-section"), name: "Zanzibar section", frame_ids: [parseId("zanzibar-layer")] }];
    return { kind: "frame", name: "Zanzibar screen", export_settings: [{ format: "png", suffix: "-zanzibar" }] };
  },
};

const release = (trap: Trap, components: Component[], pinned: boolean) => {
  trap.document.library = { releases: [createLibraryRelease("1.0.0", components, null)], ...(pinned ? { pin: "1.0.0" } : {}) };
};

/** The card as it was released has a private part; the card as it is now has none. */
function released(trap: Trap, pinned: boolean): void {
  card(trap, { token_bindings: { fill: parseId(trap.color("zanzibar-a")) } });
  const old = structuredClone(trap.document.components[0]!);
  release(trap, [old], pinned);
  const now = trap.document.components[0]!;
  now.nodes = now.nodes.filter((node) => node.id.value !== "card-secret").map((node) => ({ ...node, children: node.children.filter((id) => id.value !== "card-secret") }));
  trap.layer("open-instance", instance("card"));
}

export type TrapPlace = "in sight" | "private" | "confidential" | "hidden" | "inside a private frame" | "inside a hidden frame";
/** Where the secret layer stands. "in sight" makes it no secret: for the test that something in sight is still told. */
export const TRAP_PLACES: readonly TrapPlace[] = ["private", "confidential", "hidden", "inside a private frame", "inside a hidden frame"];

export function privateTrap(way: string, place: TrapPlace): Document {
  const nodes = [
    trapNode("board", { kind: "frame", name: "Board", geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 }, children: [parseId("title"), parseId("box")], export_settings: [{ format: "png" }] }),
    trapNode("title", { name: "Title", parent_id: parseId("board"), kind: "text", text: { characters: "Open words", font_id: "Missing Sans", font_size: 12 } }),
    trapNode("box", { name: "Box", parent_id: parseId("board"), token_bindings: { fill: parseId("open-color") } }),
  ];
  const color = { kind: { kind: "color" }, value: { r: 171, g: 18, b: 52, a: 255 } };
  const document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "Open project", site: { files: [{ path: "robots.txt", text: "User-agent: *" }] }, created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "Page", nodes, ordered_root_ids: [parseId("board")] }], active_branch: null, revision: 1,
    },
    tokens: [{ id: parseId("open-color"), name: "Open color", ...color, value: { r: 10, g: 20, b: 30, a: 255 }, alias: null } as unknown as Token],
    components: [],
  } as unknown as Document;
  const page = document.manifest.pages[0]!;
  const trap: Trap = {
    document,
    layer(id, extra) {
      const node = trapNode(id, { geometry: { x: 500, y: 0, width: 80, height: 40, rotation: 0 }, ...extra });
      page.nodes.push(node);
      if (!node.parent_id) page.ordered_root_ids.push(node.id);
      return node;
    },
    component: (id, own, extra) => { document.components.push({ id: parseId(id), name: id, root_node_id: own[0]!.id, nodes: own, overrides_whitelist: [], ...extra } as Component); },
    token(id, extra) {
      document.tokens.push({ id: parseId(id), name: `${id} name`, ...color, alias: null, ...extra } as unknown as Token);
      return id;
    },
    color: (id, extra) => trap.token(id, extra),
  };
  const secret = TRAP_WAYS[way]!(trap);
  if (!secret) return document;
  const held = place === "in sight" ? {} : place.endsWith("private frame") ? { semantic_role: "private" } : place.endsWith("hidden frame") || place === "hidden" ? { visible: false } : { semantic_role: place };
  if (place.startsWith("inside")) {
    trap.layer("zanzibar-frame", { kind: "frame", name: "Zanzibar frame", children: [parseId("zanzibar-layer")], ...held });
    trap.layer("zanzibar-layer", { name: "Zanzibar layer", ...secret, parent_id: parseId("zanzibar-frame") });
  } else trap.layer("zanzibar-layer", { name: "Zanzibar layer", ...secret, ...held });
  return document;
}
