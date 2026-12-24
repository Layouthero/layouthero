/**
 * Invented fixture documents for go14.browser.test.ts. They mirror the fixtures the
 * jsdom probes in go14.test.tsx use (same node ids, names and values) so the browser
 * run performs the same entry actions on the same content. They are imported into the
 * real app through its `.lhproj` import, i.e. the same path a user takes.
 */
import {
  FORMAT_VERSION,
  PINNED_FONT_ID,
  packArchive,
  parseId,
  type Component,
  type Document,
  type Node,
  type Token,
} from "@layouthero/core";

export function makeNode(
  o: Partial<Node> & Pick<Node, "id" | "kind" | "name" | "geometry">,
): Node {
  return {
    parent_id: o.parent_id ?? null,
    children: o.children ?? [],
    visible: true,
    locked: false,
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: o.paint ?? { kind: "none" },
    asset_ref: o.asset_ref ?? null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...(o.text !== undefined ? { text: o.text } : {}),
    ...o,
  };
}

export function makeDocument(withMissingAsset = false): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const children = [parseId("text-a")];
  const nodes: Node[] = [
    makeNode({
      id: parseId("frame-1"),
      kind: "frame",
      name: "Frame 1",
      geometry: { x: 0, y: 0, width: 300, height: 240, rotation: 0 },
      children,
    }),
    makeNode({
      id: parseId("text-a"),
      kind: "text",
      name: "Headline",
      parent_id: parseId("frame-1"),
      geometry: { x: 0, y: 0, width: 180, height: 40, rotation: 0 },
      text: { characters: "Headline", font_size: 20, font_id: "inter-regular-4.0" },
    }),
  ];
  const roots = [parseId("frame-1")];
  if (withMissingAsset) {
    nodes.push(
      makeNode({
        id: parseId("missing-asset"),
        kind: "image",
        name: "Missing image",
        geometry: { x: 200, y: 120, width: 80, height: 40, rotation: 0 },
        asset_ref: "sha256:missing",
      }),
    );
    roots.push(parseId("missing-asset"));
  }
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go14"),
      project_id: parseId("proj-go14"),
      title: "GO14 harness",
      created_at: iso,
      updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: roots }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

/** Two root frames, "Ekran A" (red) and "Ekran B" (blue); the prototype-preview probe links them through a brief. */
export function makeTwoFrameDocument(): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const frame = (id: string, name: string, x: number, r: number, g: number, b: number) =>
    makeNode({
      id: parseId(id),
      kind: "frame",
      name,
      geometry: { x, y: 0, width: 300, height: 200, rotation: 0 },
      paint: { kind: "solid", r, g, b, a: 255 },
    });
  const nodes = [frame("frame-a", "Ekran A", 0, 220, 38, 38), frame("frame-b", "Ekran B", 400, 37, 99, 235)];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-play"),
      project_id: parseId("proj-play"),
      title: "Play",
      created_at: iso,
      updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.map((node) => node.id) }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

export function makeProposalDocument(): Document {
  const doc = makeDocument();
  return {
    ...doc,
    tokens: [
      {
        id: parseId("token-existing"),
        name: "brand.primary",
        kind: { kind: "color" },
        value: { r: 88, g: 73, b: 213, a: 255 },
        alias: null,
      },
    ],
  };
}

export function makeVectorDocument(): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const curve = {
    id: "c1",
    p0: { x: 0, y: 0 },
    c1: { x: 20, y: 80 },
    c2: { x: 80, y: -20 },
    p1: { x: 100, y: 10 },
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go14-vector"),
      project_id: parseId("proj-go14-vector"),
      title: "GO14 vector",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [
            makeNode({
              id: parseId("path-1"),
              kind: "rect",
              name: "Vector Path",
              geometry: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
              paint: { kind: "solid", r: 60, g: 120, b: 220, a: 255 },
              surface: { curves: [curve] },
            }),
          ],
          ordered_root_ids: [parseId("path-1")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

export function makeTokenDocument(options: { emptyTokens?: boolean; locked?: boolean } = {}): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const root = makeNode({
    id: parseId("root-frame"),
    kind: "frame",
    name: "Card",
    locked: options.locked ?? false,
    geometry: { x: 0, y: 0, width: 320, height: 180, rotation: 0 },
    children: [parseId("override-rect"), parseId("title-text")],
    layout: {
      kind: "column",
      gap: 8,
      padding: { top: 8, right: 8, bottom: 8, left: 8 },
      align: "start",
    },
    paint: { kind: "solid", r: 245, g: 245, b: 245, a: 255 },
    token_bindings: options.emptyTokens
      ? undefined
      : {
          fill: parseId("tok-surface"),
          gap: parseId("tok-gap"),
          radius: parseId("tok-radius"),
        },
  });
  const overrideRect = makeNode({
    id: parseId("override-rect"),
    kind: "rect",
    name: "Override Box",
    parent_id: parseId("root-frame"),
    geometry: { x: 8, y: 8, width: 100, height: 40, rotation: 0 },
    paint: { kind: "solid", r: 220, g: 38, b: 38, a: 255 },
    overrides: {
      paint: { kind: "solid", r: 220, g: 38, b: 38, a: 255 },
    },
    token_bindings: options.emptyTokens ? undefined : { fill: parseId("tok-surface") },
  });
  const titleText = makeNode({
    id: parseId("title-text"),
    kind: "text",
    name: "Heading",
    parent_id: parseId("root-frame"),
    geometry: { x: 8, y: 56, width: 200, height: 32, rotation: 0 },
    paint: { kind: "solid", r: 17, g: 24, b: 39, a: 255 },
    text: { characters: "Sample Heading", font_size: 16, font_id: PINNED_FONT_ID },
    token_bindings: options.emptyTokens ? undefined : { typography: parseId("tok-heading") },
  });
  const tokens: Token[] = options.emptyTokens
    ? []
    : [
        {
          id: parseId("tok-palette"),
          name: "palette.indigo",
          kind: { kind: "color" },
          value: { r: 88, g: 73, b: 213, a: 255 },
          alias: null,
        },
        {
          id: parseId("tok-accent"),
          name: "brand.accent",
          kind: { kind: "color" },
          value: { r: 88, g: 73, b: 213, a: 255 },
          alias: parseId("tok-palette"),
        },
        {
          id: parseId("tok-surface"),
          name: "surface.card",
          kind: { kind: "color" },
          value: { r: 255, g: 255, b: 255, a: 255 },
          alias: null,
          modes: {
            light: { r: 255, g: 255, b: 255, a: 255 },
            dark: { r: 32, g: 36, b: 49, a: 255 },
          },
        },
        {
          id: parseId("tok-heading"),
          name: "type.heading",
          kind: { kind: "typography" },
          value: { font_family: "Inter", font_size: 24, line_height: 32, font_weight: 700 },
          alias: null,
        },
        {
          id: parseId("tok-gap"),
          name: "space.gap",
          kind: { kind: "spacing" },
          value: 16,
          alias: null,
        },
        {
          id: parseId("tok-radius"),
          name: "radius.card",
          kind: { kind: "radius" },
          value: 12,
          alias: null,
        },
      ];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go14-tokens"),
      project_id: parseId("proj-go14-tokens"),
      title: "GO14 tokens",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [root, overrideRect, titleText],
          ordered_root_ids: [parseId("root-frame")],
        },
      ],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens,
    components: [],
  };
}

export function makeComponentLibraryDocument(): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const tplBtnRoot = makeNode({
    id: parseId("tpl-btn-root"),
    kind: "frame",
    name: "Button Root",
    children: [parseId("tpl-btn-label")],
    geometry: { x: 0, y: 0, width: 160, height: 40, rotation: 0 },
    layout: {
      kind: "row",
      gap: 8,
      padding: { top: 8, right: 12, bottom: 8, left: 12 },
      align: "center",
    },
    paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
    semantic_role: "button",
    token_bindings: { fill: parseId("tok-primary") },
  });
  const tplBtnLabel = makeNode({
    id: parseId("tpl-btn-label"),
    kind: "text",
    name: "Button Label",
    parent_id: parseId("tpl-btn-root"),
    geometry: { x: 12, y: 10, width: 120, height: 20, rotation: 0 },
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    text: { characters: "Submit", font_size: 14, font_id: PINNED_FONT_ID },
  });
  const compBtn: Component = {
    id: parseId("comp-btn"),
    name: "ActionButton",
    group: "Actions",
    root_node_id: parseId("tpl-btn-root"),
    nodes: [tplBtnRoot, tplBtnLabel],
    overrides_whitelist: ["tpl-btn-label.text.characters", "paint", "token_bindings.fill"],
    variant_axes: [
      { name: "tone", values: ["primary", "secondary"], default_value: "primary" },
      { name: "state", values: ["default", "disabled"], default_value: "default" },
    ],
    variants: [
      { combination: { tone: "primary", state: "default" }, properties: {} },
      {
        combination: { tone: "secondary", state: "default" },
        properties: { "token_bindings.fill": { token_id: "tok-secondary" } },
      },
    ],
  };
  const compBadge: Component = {
    id: parseId("comp-badge"),
    name: "StatusBadge",
    group: "Data Display",
    root_node_id: parseId("tpl-badge-root"),
    nodes: [
      makeNode({
        id: parseId("tpl-badge-root"),
        kind: "rect",
        name: "Badge Root",
        geometry: { x: 0, y: 0, width: 80, height: 24, rotation: 0 },
        paint: { kind: "solid", r: 16, g: 185, b: 129, a: 255 },
      }),
    ],
    overrides_whitelist: ["paint"],
  };
  const inst1 = makeNode({
    id: parseId("inst-btn-1"),
    kind: "instance",
    name: "Primary CTA",
    geometry: { x: 24, y: 24, width: 160, height: 40, rotation: 0 },
    component_ref: parseId("comp-btn"),
    overrides: { "tpl-btn-label.text.characters": "Continue" },
    variant: { tone: "primary", state: "default" },
  });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go14-comp"),
      project_id: parseId("proj-go14-comp"),
      title: "GO14 components",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Main",
          nodes: [inst1],
          ordered_root_ids: [parseId("inst-btn-1")],
        },
      ],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens: [
      {
        id: parseId("tok-primary"),
        name: "brand.primary",
        kind: { kind: "color" },
        value: { r: 88, g: 73, b: 213, a: 255 },
        alias: null,
      },
      {
        id: parseId("tok-secondary"),
        name: "brand.secondary",
        kind: { kind: "color" },
        value: { r: 226, g: 232, b: 240, a: 255 },
        alias: null,
      },
    ],
    components: [compBtn, compBadge],
  };
}

/** Packs a document into `.lhproj` bytes (no assets). */
export async function packFixture(document: Document): Promise<Uint8Array> {
  const packed = await packArchive({ document, assets: {}, manifest: { assets: {} } });
  if (!packed.ok || !packed.bytes) throw new Error(`fixture archive failed: ${packed.errors.join("; ")}`);
  return packed.bytes;
}

