import { describe, it, expect } from "vitest";
import { parseId, type Document, type Node, type Page } from "@layouthero/core";
import { exportHtml, exportReact, isSupportedKind, isSupportedLayout } from "./index";

function makeRect(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? `rect-${idValue}`,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [100, 100],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    text: overrides.text ?? null,
  };
}

function makePage(idValue: string, nodes: Node[], orderedRootIds: string[]): Page {
  return {
    id: parseId(idValue),
    name: `page-${idValue}`,
    nodes,
    ordered_root_ids: orderedRootIds.map((v) => parseId(v)),
  };
}

function makeDocument(pages: Page[], tokens: any[] = []): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Test Document",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages,
      active_branch: null,
      revision: 1,
    },
    tokens,
    components: [],
  };
}

const ROW_LAYOUT = { kind: "row" as const, gap: 8, align: "start" as const, padding: { top: 0, right: 0, bottom: 0, left: 0 } };

describe("M4-02 export", () => {
  describe("isSupportedKind", () => {
    it("supports basic node kinds", () => {
      expect(isSupportedKind("frame")).toBe(true);
      expect(isSupportedKind("rect")).toBe(true);
      expect(isSupportedKind("text")).toBe(true);
      expect(isSupportedKind("image")).toBe(true);
    });
    it("rejects unsupported kinds", () => {
      expect(isSupportedKind("path")).toBe(false);
      expect(isSupportedKind("component")).toBe(false);
    });
  });

  describe("isSupportedLayout", () => {
    it("supports row and column", () => {
      expect(isSupportedLayout("row")).toBe(true);
      expect(isSupportedLayout("column")).toBe(true);
      expect(isSupportedLayout("none")).toBe(true);
    });
    // D-layout: wrap and grid frames are exported as CSS flex-wrap / grid now.
    it("supports wrap and grid, rejects unknown kinds", () => {
      expect(isSupportedLayout("wrap")).toBe(true);
      expect(isSupportedLayout("grid")).toBe(true);
      expect(isSupportedLayout("stack")).toBe(false);
    });
  });

  describe("exportHtml", () => {
    it("produces valid HTML document", () => {
      const root = makeRect("root", {
        kind: "frame",
        geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
        layout: ROW_LAYOUT,
        size_mode: ["fixed", "fixed"],
        children: [parseId("child")],
      });
      const child = makeRect("child", {
        parent_id: parseId("root"),
        geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
        size_mode: ["fixed", "fixed"],
        paint: { kind: "solid", r: 255, g: 0, b: 0, a: 255 },
      });
      const doc = makeDocument([makePage("p1", [root, child], ["root"])]);
      const result = exportHtml(doc, { format: "html", width: 1440 });
      expect(result.format).toBe("html");
      expect(result.revision).toBe(1);
      expect(result.supported).toBe(true);
      expect(result.files.length).toBeGreaterThan(0);
      const htmlFile = result.files.find((f) => f.path.endsWith(".html"));
      expect(htmlFile).toBeDefined();
      expect(htmlFile!.content).toContain("<!DOCTYPE html>");
      expect(htmlFile!.content).toContain("Test Document");
      expect(htmlFile!.content).toContain("lh-node");
      expect(htmlFile!.content).toContain("lh-id-root");
      expect(htmlFile!.content).toContain("lh-id-child");
    });
    it("includes CSS for nodes", () => {
      const root = makeRect("root", {
        kind: "frame",
        geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        layout: ROW_LAYOUT,
        size_mode: ["fixed", "fixed"],
      });
      const doc = makeDocument([makePage("p1", [root], ["root"])]);
      const result = exportHtml(doc, { format: "html" });
      const cssFile = result.files.find((f) => f.path.endsWith(".css"));
      expect(cssFile).toBeDefined();
      expect(cssFile!.content).toContain(".lh-root");
      expect(cssFile!.content).toContain("left: 0px");
      expect(cssFile!.content).toContain("top: 0px");
    });
    it("handles empty document", () => {
      const doc = makeDocument([makePage("p1", [], [])]);
      const result = exportHtml(doc, { format: "html" });
      expect(result.supported).toBe(true);
      expect(result.files.length).toBeGreaterThan(0);
    });
    it("writes no empty rule for the variables of a document without tokens", () => {
      const doc = makeDocument([makePage("p1", [makeRect("root")], ["root"])]);
      const css = exportHtml(doc, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
      expect(css).not.toContain(":root");
      expect(css).not.toMatch(/\{\s*\}/);
    });
  });

  describe("exportReact", () => {
    it("produces valid React TSX", () => {
      const root = makeRect("root", {
        kind: "frame",
        geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        layout: ROW_LAYOUT,
        size_mode: ["fixed", "fixed"],
      });
      const doc = makeDocument([makePage("p1", [root], ["root"])]);
      const result = exportReact(doc, { format: "react" });
      expect(result.format).toBe("react");
      expect(result.supported).toBe(true);
      const tsxFile = result.files.find((f) => f.path.endsWith(".tsx"));
      expect(tsxFile).toBeDefined();
      expect(tsxFile!.content).toContain("export const LHroot");
      expect(tsxFile!.content).toContain("React");
      expect(tsxFile!.content).toContain("TokenContext");
    });
  });
});

describe("export layout CSS (display and property names)", () => {
  const rowRoot = (layout: Node["layout"]) =>
    makeRect("root", {
      kind: "frame",
      geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      layout,
      size_mode: ["fixed", "fixed"],
    });
  const cssOf = (layout: Node["layout"]) => {
    const doc = makeDocument([makePage("p1", [rowRoot(layout)], ["root"])]);
    return exportHtml(doc, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
  };
  const tsxOf = (layout: Node["layout"]) => {
    const doc = makeDocument([makePage("p1", [rowRoot(layout)], ["root"])]);
    return exportReact(doc, { format: "react" }).files.find((f) => f.path.endsWith(".tsx"))!.content;
  };

  it("emits display: flex with kebab-case flex properties for a row in HTML/CSS", () => {
    const css = cssOf(ROW_LAYOUT);
    expect(css).toContain("display: flex;");
    expect(css).toContain("flex-direction: row;");
    expect(css).toContain("align-items: flex-start;");
    expect(css).toContain("justify-content: flex-start;");
    expect(css).toContain("max-width: 100px;");
    expect(css).toContain("max-height: 100px;");
  });

  it("emits display: flex and flex-direction: column for a column", () => {
    const css = cssOf({ ...ROW_LAYOUT, kind: "column" });
    expect(css).toContain("display: flex;");
    expect(css).toContain("flex-direction: column;");
  });

  it("never writes camelCase property names into CSS", () => {
    const css = cssOf(ROW_LAYOUT);
    expect(css).not.toMatch(/^\s+[a-z]+[A-Z][A-Za-z]*\s*:/m);
  });

  it("keeps display: block (no flex) for layout none", () => {
    const css = cssOf({ kind: "none" });
    expect(css).toContain("display: block;");
    expect(css).not.toContain("display: flex;");
    expect(css).not.toContain("flex-direction");
  });

  it("emits display: \"flex\" in the React style object, keeping camelCase keys", () => {
    const tsx = tsxOf(ROW_LAYOUT);
    expect(tsx).toContain('display: "flex"');
    expect(tsx).toContain('flexDirection: "row"');
    expect(tsx).not.toContain("flex-direction");
  });
});

describe("React export positioning", () => {
  const oneNodeDoc = () =>
    makeDocument([
      makePage(
        "p1",
        [makeRect("root", { kind: "frame", geometry: { x: 12, y: 34, width: 100, height: 50, rotation: 0 } })],
        ["root"],
      ),
    ]);

  it("sets position absolute so left/top take effect, like the HTML export", () => {
    const tsx = exportReact(oneNodeDoc(), { format: "react" }).files.find((f) => f.path.endsWith(".tsx"))!.content;
    expect(tsx).toContain('position: "absolute"');
    expect(tsx).toContain('left: "12px"');
    expect(tsx).toContain('top: "34px"');
  });

  it("keeps exactly one position declaration per node in the HTML/CSS export", () => {
    const css = exportHtml(oneNodeDoc(), { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
    expect(css.match(/position: absolute;/g)?.length).toBe(1);
  });
});

describe("solid paint alpha (0–255) in HTML/CSS", () => {
  const cssFor = (a: number) => {
    const node = makeRect("root", { paint: { kind: "solid", r: 10, g: 20, b: 30, a } } as Partial<Node>);
    const doc = makeDocument([makePage("p1", [node], ["root"])]);
    return exportHtml(doc, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
  };

  it("exports a semi-transparent fill as rgba with alpha / 255", () => {
    expect(cssFor(128)).toContain("rgba(10,20,30,0.502)");
  });

  it("keeps a fully opaque fill as rgb()", () => {
    expect(cssFor(255)).toContain("rgb(10,20,30)");
    expect(cssFor(255)).not.toContain("rgba(10,20,30");
  });
});
