// 0.3.8: a layer written as an <a> has no address, so without a tab index the keys never reach it.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Component, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const node = (id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, text: null, surface: null, ...over,
} as Node);

/** A link that stands on its own, and an instance that takes the role of its component's root. */
const document = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "T",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("pg"), name: "P", ordered_root_ids: [parseId("screen")],
      nodes: [node("screen", null, ["own", "placed"]), node("own", "screen", [], { semantic_role: "link" }), node("placed", "screen", [], { kind: "instance", component_ref: parseId("more") })],
    }],
  },
  tokens: [],
  components: [{ id: parseId("more"), name: "More", root_node_id: parseId("more-root"), nodes: [node("more-root", null, [], { semantic_role: "link" })], overrides_whitelist: [] } as unknown as Component],
} as unknown as Document;

const written = {
  html: [exportHtml(document, { format: "html" }), 'tabindex="0"', /<a tabindex="0"/g],
  react: [exportReact(document, { format: "react" }), "tabIndex: 0", /createElement\("a", \{ [^}]*?.*?tabIndex: 0/g],
  tailwind: [exportTailwind(document), 'tabindex="0"', /<a tabindex="0"/g],
} as const;

describe.each(Object.entries(written))("%s export of a link without an address", (_, [result, , pattern]) => {
  it("lets the keys reach it, on its own and as an instance of a component whose root is a link", () => {
    const text = result.files.filter((file) => !file.path.endsWith(".md")).map((file) => file.content).join("\n");
    expect(text.match(pattern)).toHaveLength(2);
  });
});
