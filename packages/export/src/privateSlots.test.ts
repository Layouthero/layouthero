// 0.3.5: a slot and its private content through the exports. The reduction is shared, so
// HTML, React and Tailwind all see the same document withoutPrivateLayers made.
import { describe, expect, it } from "vitest";
import {
  parseDocumentJson, parseId, PINNED_FONT_ID, toJson, withoutPrivateLayers,
  type Component, type Document, type Node,
} from "@layouthero/core";
import { expandInstances, exportHtml, exportReact, exportTailwind, inStoredIds } from "./index";

const ID = parseId;
const words = (id: string, parent: string | null, characters: string, extra: Partial<Node> = {}): Node => ({
  id: ID(id), kind: "text", name: id, parent_id: parent ? ID(parent) : null, children: [],
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 120, height: 20, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1e5, 1e5],
  paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, text: { characters, font_size: 14, font_id: PINNED_FONT_ID }, ...extra,
});
const frame = (id: string, parent: string | null, children: string[] = [], extra: Partial<Node> = {}): Node => ({
  id: ID(id), kind: "frame", name: id, parent_id: parent ? ID(parent) : null, children: children.map(ID),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 60, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1e5, 1e5],
  paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

function card(privateActions: boolean): Component {
  return {
    id: ID("card"), name: "card", root_node_id: ID("card-root"), overrides_whitelist: [],
    nodes: [
      frame("card-root", null, ["host-actions", "host-header", "card-label"]),
      frame("host-actions", "card-root", [], privateActions ? { semantic_role: "private" } : {}),
      frame("host-header", "card-root"),
      words("card-label", "card-root", "PUBLIC label"),
    ],
    slots: [
      { name: "SECRET Actions", node_id: ID("host-actions"), id: "actions", description: "SECRET description", allowed_kinds: ["text"] },
      { name: "Header", node_id: ID("host-header"), id: "header", allowed_kinds: ["text"] },
    ],
  } as unknown as Component;
}

function documentOf(privateActions: boolean): Document {
  return {
    manifest: {
      format_version: 1, document_id: ID("d"), project_id: ID("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{
        id: ID("pg"), name: "P",
        nodes: [
          frame("use", null, ["in-actions", "in-header", "secret-content"], { kind: "instance", component_ref: ID("card") }),
          words("in-actions", "use", "SECRET in actions", { slot: "actions" }),
          words("in-header", "use", "PUBLIC in header", { slot: "header" }),
          words("secret-content", "use", "SECRET content", { slot: "header", semantic_role: "private" }),
        ],
        ordered_root_ids: [ID("use")],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [card(privateActions)],
  } as unknown as Document;
}

const everything = (document: Document): string =>
  [
    ...exportHtml(document, { format: "html" }).files,
    ...exportReact(document, { format: "react" }).files,
    ...exportTailwind(document).files,
  ].map((file) => file.content).join("\n");

describe("private slots through the exports", () => {
  it("leaves a private layer in a slot out of HTML, React and Tailwind", () => {
    const document = documentOf(false);
    expect(parseDocumentJson(toJson(document)).ok).toBe(true);
    const written = everything(withoutPrivateLayers(document).document);
    expect(written).not.toContain("SECRET content");
    expect(written).toContain("PUBLIC in header");
    expect(written).toContain("SECRET in actions");
  });

  it("leaves a private slot frame, its name and its content out of every package", () => {
    const written = everything(withoutPrivateLayers(documentOf(true)).document);
    expect(written).not.toContain("SECRET");
    expect(written).toContain("PUBLIC in header");
    expect(written).toContain("PUBLIC label");
  });

  it("keeps a remark about slot content on its own id, and points a template remark at the page instance", () => {
    const expanded = expandInstances(documentOf(false));
    // The content layer is a page layer: expansion adopts it into the slot frame but gives it no template id.
    expect(expanded.templates.has("in-actions")).toBe(false);
    const frameId = expanded.document.manifest.pages[0]!.nodes.find((node) => node.id.value === "in-actions")!.parent_id!.value;
    expect(frameId).toContain("__host-actions");
    const moved = inStoredIds(
      [
        { ruleId: "X", severity: "warning", nodeId: ID("use__card-label"), message: "bad use__card-label" },
        { ruleId: "X", severity: "warning", nodeId: ID("in-actions"), message: "bad in-actions" },
      ],
      expanded,
    );
    expect(moved[0]!.nodeId!.value).toBe("use");
    expect(moved[0]!.message).toBe("bad card-label");
    expect(moved[1]!.nodeId!.value).toBe("in-actions");
    expect(moved[1]!.message).toBe("bad in-actions");
  });
});
