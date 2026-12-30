import { describe, expect, it } from "vitest";
import type { Document, Node } from "@layouthero/core";
import { fromJson, parseId, toJson } from "@layouthero/core";
import { exportHtml, exportReact } from "./html";
import { exportReactProject } from "./reactProject";

const id = parseId;

function node(name: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: id(name), kind: children.length > 0 ? "frame" : "rect", name, parent_id: parent ? id(parent) : null,
    children: children.map(id), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, ...over,
  } as Node;
}

const padding = { top: 0, right: 0, bottom: 0, left: 0 };

function doc(rootMode: "fill" | "fixed", ranges = true): Document {
  const phone = [{ range_ids: [id("phone")], set: {} as Record<string, unknown> }];
  const override = (set: Record<string, unknown>) => (ranges ? [{ ...phone[0]!, set }] : undefined);
  return fromJson(
    toJson({
      manifest: {
        format_version: 1, document_id: id("doc"), project_id: id("prj"), title: "T",
        created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z", active_branch: null, revision: 1,
        ...(ranges ? { breakpoints: [{ id: id("phone"), name: "Phone", min_width: 0, max_width: 768 }] } : {}),
        pages: [
          {
            id: id("pg"), name: "P", ordered_root_ids: [id("root")],
            nodes: [
              node("root", null, ["a", "b"], {
                size_mode: [rootMode, "hug"],
                layout: { kind: "row", gap: 8, padding, align: "start" },
                width_overrides: override({ layout: { kind: "column", gap: 4, padding, align: "start" } }),
              } as Partial<Node>),
              node("a", "root", [], { visible: false, width_overrides: override({ visible: true }) } as Partial<Node>),
              node("b", "root", []),
            ],
          },
        ],
      },
      tokens: [], components: [],
    } as unknown as Document),
  );
}

const html = (document: Document) => exportHtml(document, { format: "html" });

describe("export: width overrides", () => {
  it("writes a range media query with only what differs", () => {
    const out = html(doc("fill"));
    const css = out.files[1]!.content;
    expect(css).toContain("@media (0px <= width < 768px) {");
    const media = css.slice(css.indexOf("@media (0px"));
    expect(media).toContain("flex-direction: column;");
    expect(media).toContain("gap: 4px;");
    expect(media).not.toContain("box-sizing");
    expect(out.files[0]!.content).not.toMatch(/lh-hidden[^"]*lh-a"/);
    expect(out.diagnostics.map((d) => d.ruleId)).toContain("BREAKPOINT_RANGE_GAP");
  });

  it("hides a layer that keeps space with visibility, also in a width range", () => {
    const document = fromJson(
      toJson({
        manifest: {
          format_version: 1, document_id: id("doc"), project_id: id("prj"), title: "T",
          created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z", active_branch: null, revision: 1,
          breakpoints: [{ id: id("phone"), name: "Phone", min_width: 0, max_width: 768 }],
          pages: [
            {
              id: id("pg"), name: "P", ordered_root_ids: [id("root")],
              nodes: [
                node("root", null, ["a", "b"], {
                  size_mode: ["fill", "hug"],
                  layout: { kind: "row", gap: 8, padding, align: "start" },
                } as Partial<Node>),
                node("a", "root", [], { keeps_space: true, width_overrides: [{ range_ids: [id("phone")], set: { visible: false } }] } as Partial<Node>),
                node("b", "root", []),
              ],
            },
          ],
        },
        tokens: [], components: [],
      } as unknown as Document),
    );
    const out = html(document);
    const css = out.files[1]!.content;
    const media = css.slice(css.indexOf("@media (0px"));
    expect(media).toContain("visibility: hidden");
    expect(media).not.toContain("display: none");
    expect(out.files[0]!.content).toMatch(/lh-a"/);
  });

  it("warns and keeps the base values when the root does not fill the width", () => {
    const out = html(doc("fixed"));
    expect(out.files[1]!.content).not.toContain("(0px <= width");
    expect(out.diagnostics.find((d) => d.ruleId === "WIDTH_OVERRIDES_ROOT_NOT_FILL")?.severity).toBe("warning");
    expect(out.supported).toBe(true);
  });

  it("adds a stylesheet to React exports, and nothing without ranges", () => {
    const react = exportReact(doc("fill"), { format: "react" });
    expect(react.files.map((f) => f.path)).toEqual(["Document-doc.tsx", "Document-doc.react.css"]);
    expect(react.files[1]!.content).toContain("flex-direction: column !important;");
    // The package has both exports in one folder; a Mac and Windows do not tell names apart by capitals.
    const together = [...html(doc("fill")).files, ...react.files].map((f) => f.path.toLowerCase());
    expect(new Set(together).size).toBe(together.length);
    const project = exportReactProject(doc("fill"));
    const file = (path: string) => project.files.find((f) => f.path === path)!.content;
    expect(file("src/styles.css")).toContain("@media (0px <= width < 768px)");
    expect(file("src/components/Document.tsx")).not.toContain("Document-doc.react.css");

    const plain = exportReact(doc("fill", false), { format: "react" });
    expect(plain.files).toHaveLength(1);
    expect(html(doc("fill", false)).files[1]!.content).not.toContain("@media (0px");
  });
});
