// A paste into another project, where a value has to follow layers with other ids, properties and a swap at once.
import { describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  PINNED_FONT_ID,
  effectiveArtworkTheme,
  parseId,
  planClipboardPaste,
  resolveInstance,
  serializeClipboard,
  DocumentStore,
  type Component,
  type Document,
  type Node,
} from "./index";

const layer = (id: string, name: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node =>
  ({
    id: parseId(id), name, kind, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 80, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  }) as Node;
const words = (id: string, name: string, parent: string, characters: string): Node =>
  layer(id, name, "text", parent, { text: { characters, font_size: 14, font_id: PINNED_FONT_ID } });

/** Card holds Badge and may swap it for Ribbon. `p` goes in front of every id, `title` is what the card says itself. */
function library(p: string, title: string): Component[] {
  const small = (name: string, key: string): Component => ({
    id: parseId(`${p}${key}`), name, root_node_id: parseId(`${p}${key}-root`), overrides_whitelist: [`${p}${key}-text.text.characters`],
    nodes: [layer(`${p}${key}-root`, name, "frame", null, { children: [parseId(`${p}${key}-text`)] }), words(`${p}${key}-text`, "Label", `${p}${key}-root`, name)],
    properties: [{ id: `${p}${key}-label`, name: "Label", type: "text", default: name, targets: [`${p}${key}-text.text.characters`] }],
  });
  return [
    {
      id: parseId(`${p}card`), name: "Card", root_node_id: parseId(`${p}card-root`), overrides_whitelist: [`${p}card-title.text.characters`],
      nodes: [
        layer(`${p}card-root`, "Card", "frame", null, { children: [parseId(`${p}card-title`), parseId(`${p}card-badge`)] }),
        words(`${p}card-title`, "Title", `${p}card-root`, title),
        layer(`${p}card-badge`, "Badge", "instance", `${p}card-root`, { component_ref: parseId(`${p}badge`) }),
      ],
      properties: [{ id: `${p}mark`, name: "Mark", type: "instance", default: `${p}badge`, targets: [`${p}card-badge.component`], preferred: [`${p}ribbon`] }],
      nested_properties: [`${p}card-badge`],
    },
    small("Badge", "badge"),
    small("Ribbon", "ribbon"),
  ];
}

const project = (id: string, nodes: Node[], components: Component[]): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId(id), project_id: parseId(`${id}-project`), title: id,
    created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null, revision: 1,
    pages: [{ id: parseId(`${id}-page`), name: "Page", nodes, ordered_root_ids: nodes.map((node) => node.id) }],
  },
  tokens: [],
  components,
});

function pasted(target: Document, choice?: "use-existing" | "keep-both") {
  const source = project("from", [
    layer("placed", "Placed", "instance", null, {
      component_ref: parseId("a-card"),
      overrides: { "a-mark": "a-ribbon", "a-card-title.text.characters": "Typed", "a-card-badge/a-ribbon-label": "In the ribbon" },
    }),
  ], library("a-", "Title"));
  let next = 0;
  const plan = planClipboardPaste({
    payload: serializeClipboard(source, "from-page", ["placed"]),
    document: target, pageId: target.manifest.pages[0]!.id, newId: () => ({ value: `new-${(next += 1)}` }),
    ...(choice ? { componentChoices: { "a-card": choice, "a-badge": choice, "a-ribbon": choice } } : {}),
  } as Parameters<typeof planClipboardPaste>[0]);
  if (!plan.ok) throw new Error(plan.message);
  const store = new DocumentStore({ document: target });
  const applied = store.applyBatch({ expected_revision: 1, operations: plan.operations });
  if (!applied.ok) throw new Error(applied.error.message);
  const after = store.getDocument();
  const node = after.manifest.pages[0]!.nodes[0]!;
  const card = resolveInstance(after, node, effectiveArtworkTheme(after));
  return { after, node, texts: card.resolved_nodes.flatMap((item) => item.node.text?.characters ?? []), card };
}

describe("an instance with a swap pasted into another project", () => {
  it("takes the components along, each value on its new layer", () => {
    const { after, node, texts } = pasted(project("to", [], []));
    const component = (name: string) => after.components.find((item) => item.name === name)!;
    const [card, ribbon] = [component("Card"), component("Ribbon")];
    const badge = card.nodes.find((item) => item.name === "Badge")!;
    expect(texts).toEqual(["Typed"]);
    expect(node.overrides).toEqual({
      "a-mark": ribbon.id.value,
      [`${card.nodes.find((item) => item.name === "Title")!.id.value}.text.characters`]: "Typed",
      [`${badge.id.value}/a-ribbon-label`]: "In the ribbon",
    });
    expect(card.nested_properties).toEqual([badge.id.value]);
    expect(card.properties![0]).toMatchObject({ default: component("Badge").id.value, preferred: [ribbon.id.value], targets: [`${badge.id.value}.component`] });
  });

  it("follows the names into the components that the project has already", () => {
    const { node, texts } = pasted(project("to", [], library("b-", "Other title")), "use-existing");
    expect(node.component_ref).toEqual({ value: "b-card" });
    expect(texts).toEqual(["Typed"]);
    expect(node.overrides).toEqual({ "b-mark": "b-ribbon", "b-card-title.text.characters": "Typed", "b-card-badge/b-ribbon-label": "In the ribbon" });
  });
});
