// V5-A02: a design with hidden, private and confidential layers, and with a variable, a component, a font, a link,
// a review mark and a library release that only they use. Every word that must not reach an agent starts with "zz-"
// (ids), "Zebra" (hidden) or "Quokka" and "Walrus" (private and confidential).
import { FORMAT_VERSION, createLibraryRelease, parseId, type Component, type Document, type Node, type Token } from "@layouthero/core";

const PUBLIC_FONT = "a".repeat(64);
const HIDDEN_FONT = "b".repeat(64);
const PRIVATE_FONT = "c".repeat(64);
const face = (sha: string) => `font:${sha}@400`;

export function layer(id: string, over: Partial<Node> & { parent?: string; kids?: string[] } = {}): Node {
  const { parent, kids, ...rest } = over;
  return {
    id: parseId(id), kind: rest.text ? "text" : kids ? "frame" : "rect", name: id,
    parent_id: parent ? parseId(parent) : null, children: (kids ?? []).map((child) => parseId(child)),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 80, height: 20, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...rest,
  };
}

const text = (characters: string, font = face(PUBLIC_FONT)) => ({ characters, font_size: 12, font_id: font });
const color = (id: string, name: string, over: Partial<Token> = {}): Token => ({ id: parseId(id), name, kind: { kind: "color" }, value: "#336699", alias: null, ...over });
const bound = (id: string) => ({ fill: parseId(id) });

const component = (id: string, name: string, root: string, nodes: Node[], over: Partial<Component> = {}): Component => ({
  id: parseId(id), name, root_node_id: parseId(root), nodes, overrides_whitelist: [], ...over,
});

export const HIDDEN_WORDS = [
  "zz-hidden", "zz-hidden-group", "zz-hidden-child", "zz-token-hidden", "Zebra draft headline", "Zebra draft copy",
  "Zebra old block", "Zebra old line", "Zebra old figure", "Zebra Sans", "Zebra spacing",
];
export const PRIVATE_WORDS = [
  "zz-private", "zz-private-child", "zz-secret-instance", "zz-confidential", "zz-comp-secret", "zz-comp-inner",
  "zz-token-secret", "zz-token-base", "zz-link-secret", "zz-part-private",
  "Quokka private board", "Quokka salary line", "Quokka salary figure", "Quokka Serif", "Quokka brand color",
  "Quokka base color", "Quokka secret card", "Quokka inner chip", "Quokka inner note", "Quokka part words",
  "Quokka instance words", "Walrus merger board", "Walrus target",
];

export function withheldFixture(): Document {
  const card = component("c-card", "Card", "c-root", [
    layer("c-root", { kids: ["c-label", "zz-part-private"] }),
    layer("c-label", { parent: "c-root", text: text("Label") }),
    layer("zz-part-private", { parent: "c-root", name: "Quokka inner note", text: text("Quokka part words"), semantic_role: "private" }),
  ], { overrides_whitelist: ["c-label.text", "c-label.visible", "zz-part-private.text"] });
  const unused = component("c-unused", "Unused badge", "u-root", [layer("u-root", { kids: [] })]);
  const inner = component("zz-comp-inner", "Quokka inner chip", "zz-i-root", [layer("zz-i-root", { kids: [] })]);
  const secret = component("zz-comp-secret", "Quokka secret card", "zz-s-root", [
    layer("zz-s-root", { kids: ["zz-s-inner"] }),
    layer("zz-s-inner", { parent: "zz-s-root", kind: "instance", component_ref: parseId("zz-comp-inner") }),
  ]);
  const release = createLibraryRelease("1.0.0", [card, secret, inner], null);

  const nodes: Node[] = [
    layer("board", { kids: ["title", "card", "zz-hidden", "zz-hidden-group"], token_bindings: bound("t-shared") }),
    layer("title", { parent: "board", text: text("Public title"), token_bindings: bound("t-public") }),
    layer("card", {
      parent: "board", kind: "instance", component_ref: parseId("c-card"),
      overrides: { "c-label.text": text("Public label"), "zz-part-private.text": text("Quokka instance words") },
    }),
    layer("zz-hidden", { parent: "board", name: "Zebra draft headline", text: text("Zebra draft copy", face(HIDDEN_FONT)), visible: false }),
    layer("zz-hidden-group", {
      parent: "board", name: "Zebra old block", kids: ["zz-hidden-child"], visible: false,
      layout: { kind: "row", gap: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
      token_bindings: { gap: parseId("zz-token-hidden") },
    }),
    layer("zz-hidden-child", { parent: "zz-hidden-group", name: "Zebra old line", text: text("Zebra old figure") }),
    layer("zz-private", { name: "Quokka private board", kids: ["zz-private-child", "zz-secret-instance"], semantic_role: "private", token_bindings: bound("t-shared") }),
    layer("zz-private-child", { parent: "zz-private", name: "Quokka salary line", text: text("Quokka salary figure", face(PRIVATE_FONT)), token_bindings: bound("zz-token-secret") }),
    layer("zz-secret-instance", { parent: "zz-private", kind: "instance", component_ref: parseId("zz-comp-secret") }),
    layer("zz-confidential", { name: "Walrus merger board", kids: [], semantic_role: "confidential" }),
    layer("zz-confidential-child", { parent: "zz-confidential", name: "Walrus target" }),
  ];
  nodes.find((node) => node.id.value === "zz-confidential")!.children = [parseId("zz-confidential-child")];

  const font = (sha256: string, family: string) => ({ sha256, family, name: `${family}.ttf`, weight: 400, license: "not stated", source: { kind: "file" as const } });
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"),
      title: "Shop", created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{
        id: parseId("page-1"), name: "Home", nodes,
        ordered_root_ids: [parseId("board"), parseId("zz-private"), parseId("zz-confidential")],
        prototype: {
          start_frame_id: parseId("zz-private"),
          links: [{ id: parseId("zz-link-secret"), source_node_id: parseId("title"), trigger: "click", target_frame_id: parseId("zz-private") }],
        },
      }],
      active_branch: null, revision: 1,
    },
    tokens: [
      color("t-public", "Text"),
      color("t-shared", "Surface"),
      color("t-base", "Blue"),
      color("t-semantic", "Accent", { alias: parseId("t-base") }),
      color("t-unused", "Spare"),
      color("zz-token-secret", "Quokka brand color", { alias: parseId("zz-token-base") }),
      color("zz-token-base", "Quokka base color"),
      { id: parseId("zz-token-hidden"), name: "Zebra spacing", kind: { kind: "spacing" }, value: 4, alias: null },
    ],
    components: [card, unused, inner, secret],
    library: { releases: [release] },
    quality_reviews: [{ rule: "contrast", node_id: parseId("zz-private-child"), fingerprint: "f", actor: "a", at: "2026-12-26T00:00:00Z" }],
    fonts: [font(PUBLIC_FONT, "Open Sans"), font(HIDDEN_FONT, "Zebra Sans"), font(PRIVATE_FONT, "Quokka Serif")],
  };
}
