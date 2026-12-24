// gfi-05 acceptance test. FAILS on the current tree and must pass once the issue is fixed.
// Run: pnpm --filter @layouthero/export exec vitest run --root ../.. docs/contributing/acceptance/gfi-05-export-solid-alpha.test.ts
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "../../../packages/core/src/index";
import { exportHtml, exportReact } from "../../../packages/export/src/html";

function makeDoc(alpha: number): Document {
  const node: Node = {
    id: parseId("rect-1"),
    kind: "rect",
    name: "overlay",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [200, 200],
    paint: { kind: "solid", r: 10, g: 20, b: 30, a: alpha },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: null,
  };
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Alpha Export",
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [node],
          ordered_root_ids: [node.id],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

describe("gfi-05 exportHtml and exportReact preserve solid paint alpha (0..255)", () => {
  it("keeps emitting rgb() for fully opaque paint (a = 255)", () => {
    const html = exportHtml(makeDoc(255), { format: "html" });
    const css = html.files.find((f) => f.path.endsWith(".css"))!.content;
    expect(css).toContain("background-color: rgb(10,20,30);");

    const react = exportReact(makeDoc(255), { format: "react" });
    const tsx = react.files[0]!.content;
    expect(tsx).toContain('backgroundColor: "rgb(10,20,30)"');
  });

  it.each([128, 254])(
    "emits rgba() for semi-transparent solid paint with a = %d",
    (alpha) => {
      const expected = `rgba(10,20,30,${alpha / 255})`;
      const html = exportHtml(makeDoc(alpha), { format: "html" });
      const css = html.files.find((f) => f.path.endsWith(".css"))!.content;
      expect(css, `CSS background-color for alpha ${alpha}`).toContain(`background-color: ${expected};`);

      const react = exportReact(makeDoc(alpha), { format: "react" });
      const tsx = react.files[0]!.content;
      expect(tsx, `React backgroundColor for alpha ${alpha}`).toContain(`backgroundColor: "${expected}"`);
    },
  );

  it("emits rgba() for fully transparent paint (a = 0)", () => {
    const html = exportHtml(makeDoc(0), { format: "html" });
    const css = html.files.find((f) => f.path.endsWith(".css"))!.content;
    expect(css).toContain("background-color: rgba(10,20,30,0);");
  });
});
