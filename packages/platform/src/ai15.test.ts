// AI15 — code to project: allowed local HTML/CSS page -> editable layers with
// a DOM source map; text and spacing edits do not rasterize the page; scripts
// are never executed and missing pieces are listed in the report.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  PINNED_FONT_ID,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import { importCodePage, type CodePageImportResult } from "./index";

const PAGE_HTML = `<!DOCTYPE html>
<html lang="pl">
<head><title>Przykład lokalny</title></head>
<body class="page">
  <main class="hero" data-component="hero-card" aria-label="Hero card">
    <h1 class="hero-title" id="headline">Przedmioty, które zmieniają przestrzeń</h1>
    <p class="hero-copy" id="copy">Opis lokalnej strony testowej.</p>
    <button class="cta" id="cta" aria-label="Kup teraz">Kup teraz</button>
  </main>
</body>
</html>`;

const PAGE_CSS = `body {
  margin: 0;
  padding: 24px;
  background: #f4f6fb;
  color: #0f172a;
  font-size: 16px;
}
.hero {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 24px;
  background-color: #ffffff;
}
.hero-title {
  font-size: 32px;
}
.hero-copy {
  font-size: 16px;
}
.cta {
  display: flex;
  gap: 8px;
  padding: 12px 20px;
  background-color: #1d4ed8;
  color: #ffffff;
}`;

function findNode(document: Document, nodeId: string): Node {
  for (const page of document.manifest.pages) {
    const node = page.nodes.find((candidate) => candidate.id.value === nodeId);
    if (node) return node;
  }
  throw new Error(`Node ${nodeId} not found`);
}

function sourceEntry(result: CodePageImportResult, suffix: string) {
  const entry = result.source_map.find((candidate) => candidate.source.dom_path.endsWith(suffix));
  if (!entry) throw new Error(`No source map entry ending with ${suffix}`);
  return entry;
}

function textOf(node: Node): string | null {
  return node.text && "characters" in node.text ? String(node.text.characters) : null;
}

describe("AI15 — code to project converts supported DOM into editable layers with a source map", () => {
  it("names a background blur once when a page writes it for Safari too", () => {
    const imported = importCodePage(
      {
        page_name: "glass.html",
        html: '<body><div class="glass"></div></body>',
        css: ".glass { -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); }",
      },
      { document_id: "doc-glass", project_id: "proj-glass", title: "Glass" },
    );
    const named = imported.report.missing.filter((entry) => entry.message.includes("backdrop-filter"));
    expect(named.map((entry) => entry.message.includes("-webkit-"))).toEqual([false]);
  });

  it("edits text and spacing on editable layers without rasterization and keeps the source map stable", () => {
    const imported = importCodePage(
      { page_name: "index.html", html: PAGE_HTML, css: PAGE_CSS, viewport_width: 1024 },
      { document_id: "doc-ai15", project_id: "proj-ai15", title: "AI15 import" },
    );

    expect(imported.schema).toBe("layouthero.code-to-project.v1");
    expect(imported.report.validation).toBe("ok");
    expect(imported.report.scripts_executed).toBe(0);
    expect(imported.report.network_requests).toBe(0);
    expect(imported.report.raster_layers).toBe(0);
    expect(imported.report.supported).toEqual({ frames: 2, text_layers: 3, total_nodes: 5 });
    expect(imported.report.missing).toEqual([]);

    // Source map: unique DOM paths -> stable node IDs for every editable layer.
    expect(imported.source_map).toHaveLength(5);
    expect(new Set(imported.source_map.map((entry) => entry.source.dom_path)).size).toBe(5);
    expect(new Set(imported.source_map.map((entry) => entry.node_id)).size).toBe(5);
    const rootEntry = imported.source_map.find((entry) => entry.node_id === "code-root")!;
    expect(rootEntry.role).toBe("frame");
    expect(rootEntry.source.dom_path).toBe("html:1>body.page:1");
    expect(rootEntry.source.tag).toBe("body");

    const heroEntry = sourceEntry(imported, "main.hero:1");
    const headlineEntry = sourceEntry(imported, "h1.hero-title:1");
    const copyEntry = sourceEntry(imported, "p.hero-copy:2");
    const buttonEntry = sourceEntry(imported, "button.cta:3");
    expect(headlineEntry.source).toMatchObject({
      page: "index.html",
      tag: "h1",
      id: "headline",
      classes: ["hero-title"],
    });
    expect(buttonEntry.source).toMatchObject({
      tag: "button",
      aria_label: "Kup teraz",
    });

    const document = imported.document;
    const hero = findNode(document, heroEntry.node_id);
    expect(hero.kind).toBe("frame");
    expect(hero.layout).toEqual({
      kind: "column",
      gap: 16,
      padding: { top: 24, right: 24, bottom: 24, left: 24 },
      align: "start",
    });
    expect(hero.parent_id).toEqual(parseId("code-root"));
    expect(hero.children.map((id) => id.value)).toEqual([
      headlineEntry.node_id,
      copyEntry.node_id,
      buttonEntry.node_id,
    ]);

    const headline = findNode(document, headlineEntry.node_id);
    expect(headline.kind).toBe("text");
    expect(textOf(headline)).toBe("Przedmioty, które zmieniają przestrzeń");
    expect(headline.text).toMatchObject({
      characters: "Przedmioty, które zmieniają przestrzeń",
      font_size: 32,
      font_id: PINNED_FONT_ID,
    });
    const copy = findNode(document, copyEntry.node_id);
    expect(textOf(copy)).toBe("Opis lokalnej strony testowej.");
    const button = findNode(document, buttonEntry.node_id);
    expect(button.kind).toBe("text");
    expect(button.semantic_role).toBe("button");
    expect(textOf(button)).toBe("Kup teraz");

    // No raster layer: only editable frame/text nodes, no image or asset refs.
    const allNodes = document.manifest.pages.flatMap((page) => page.nodes);
    expect(allNodes).toHaveLength(5);
    expect(allNodes.every((node) => node.kind === "frame" || node.kind === "text")).toBe(true);
    expect(allNodes.every((node) => node.kind !== "image")).toBe(true);
    expect(allNodes.every((node) => node.asset_ref === null)).toBe(true);

    // DOM and document trees are part of the report/evidence.
    expect(imported.report.dom).toMatchObject({
      tag: "body",
      path: "html:1>body.page:1",
      node_id: "code-root",
    });
    expect(imported.report.dom.children.map((child) => child.tag)).toEqual(["main"]);
    expect(imported.report.dom.children[0]!.node_id).toBe(heroEntry.node_id);
    expect(imported.report.dom.children[0]!.children.map((child) => [child.tag, child.node_id])).toEqual([
      ["h1", headlineEntry.node_id],
      ["p", copyEntry.node_id],
      ["button", buttonEntry.node_id],
    ]);
    expect(imported.report.document_tree).toEqual([
      expect.objectContaining({
        node_id: "code-root",
        kind: "frame",
        layout: "column",
        gap: 0,
        padding: 24,
        children: [
          expect.objectContaining({
            node_id: heroEntry.node_id,
            kind: "frame",
            layout: "column",
            gap: 16,
            padding: 24,
            children: [
              expect.objectContaining({ node_id: headlineEntry.node_id, kind: "text", text: "Przedmioty, które zmieniają przestrzeń" }),
              expect.objectContaining({ node_id: copyEntry.node_id, kind: "text", text: "Opis lokalnej strony testowej." }),
              expect.objectContaining({ node_id: buttonEntry.node_id, kind: "text", text: "Kup teraz" }),
            ],
          }),
        ],
      }),
    ]);

    // Edit text and spacing only through the validated DocumentStore command API.
    const store = new DocumentStore({ document });
    const textEdit = store.applyBatch({
      expected_revision: 1,
      operations: [
        {
          kind: "UpdateNode",
          id: parseId(headlineEntry.node_id),
          patch: {
            text: {
              characters: "Nowy nagłówek po edycji",
              font_size: 32,
              font_id: PINNED_FONT_ID,
            },
          },
        },
      ],
    });
    expect(textEdit.ok).toBe(true);
    if (!textEdit.ok) throw new Error(textEdit.error.message);
    expect(textEdit.value.revision).toBe(2);

    const spacingEdit = store.applyBatch({
      expected_revision: 2,
      operations: [
        {
          kind: "UpdateNode",
          id: parseId(heroEntry.node_id),
          patch: {
            layout: {
              kind: "column",
              gap: 24,
              padding: { top: 32, right: 32, bottom: 32, left: 32 },
              align: "start",
            },
          },
        },
      ],
    });
    expect(spacingEdit.ok).toBe(true);
    if (!spacingEdit.ok) throw new Error(spacingEdit.error.message);
    expect(spacingEdit.value.revision).toBe(3);

    const afterEdit = store.getDocument();
    expect(textOf(findNode(afterEdit, headlineEntry.node_id))).toBe("Nowy nagłówek po edycji");
    expect(findNode(afterEdit, heroEntry.node_id).layout).toEqual({
      kind: "column",
      gap: 24,
      padding: { top: 32, right: 32, bottom: 32, left: 32 },
      align: "start",
    });
    // Source map still resolves every DOM path to the same stable node ID and
    // the page is still vector-editable (no rasterization after editing).
    for (const entry of imported.source_map) {
      const node = findNode(afterEdit, entry.node_id);
      expect(node.kind).toBe(entry.role);
      expect(node.asset_ref).toBeNull();
    }
    expect(afterEdit.manifest.pages[0]!.nodes.every((node) => node.kind !== "image")).toBe(true);

    const undone = store.undo({ expected_revision: 3 });
    expect(undone.ok).toBe(true);
    expect(findNode(store.getDocument(), heroEntry.node_id).layout).toMatchObject({
      kind: "column",
      gap: 16,
      padding: { top: 24, right: 24, bottom: 24, left: 24 },
    });
    expect(textOf(findNode(store.getDocument(), headlineEntry.node_id))).toBe("Nowy nagłówek po edycji");

    const redone = store.redo({ expected_revision: 4 });
    expect(redone.ok).toBe(true);
    expect(findNode(store.getDocument(), heroEntry.node_id).layout).toMatchObject({
      kind: "column",
      gap: 24,
      padding: { top: 32, right: 32, bottom: 32, left: 32 },
    });
  });

  it("never executes foreign scripts and reports missing pieces explicitly", () => {
    const globals = globalThis as Record<string, unknown>;
    delete globals["__layoutheroScriptExecuted"];
    const html = `<!DOCTYPE html>
<html><body>
  <main class="hero">
    <h1>Bezpieczny import</h1>
    <script>
      globalThis.__layoutheroScriptExecuted = true;
      document.body.innerHTML = "mutated";
    </script>
    <iframe src="https://example.test/embed"></iframe>
    <img src="https://example.test/photo.png" alt="Zdjęcie">
    <marquee>Skrolowany tekst</marquee>
    <template><p>Ukryty szablon</p></template>
  </main>
</body></html>`;
    const css = `.hero { display: flex; gap: 12px; animation: fade 1s; box-shadow: 0 0 4px #000; }`;
    const imported = importCodePage({ page_name: "niezaufana.html", html, css });

    expect(globals["__layoutheroScriptExecuted"]).toBeUndefined();
    expect(imported.report.scripts_executed).toBe(0);
    expect(imported.report.network_requests).toBe(0);
    expect(imported.report.raster_layers).toBe(0);

    const codes = imported.report.missing.map((entry) => entry.code);
    expect(codes).toContain("SCRIPT_NOT_EXECUTED");
    expect(codes).toContain("IFRAME_UNSUPPORTED");
    expect(codes).toContain("IMAGE_NOT_IMPORTED");
    expect(codes).toContain("EXTERNAL_ASSET_UNSUPPORTED");
    expect(codes).toContain("UNSUPPORTED_TAG");
    expect(codes).toContain("SHADOW_DOM_UNSUPPORTED");
    expect(codes).toContain("CSS_PROPERTY_UNSUPPORTED");

    const scriptMissing = imported.report.missing.find((entry) => entry.code === "SCRIPT_NOT_EXECUTED")!;
    expect(scriptMissing.dom_path).toContain("script:");
    expect(scriptMissing.message).toContain("not executed");
    expect(scriptMissing.tag).toBe("script");
    expect(imported.report.missing.find((entry) => entry.code === "IFRAME_UNSUPPORTED")!.dom_path).toContain("iframe:");
    expect(imported.report.missing.find((entry) => entry.code === "IMAGE_NOT_IMPORTED")!.dom_path).toContain("img:");
    expect(imported.report.missing.find((entry) => entry.code === "UNSUPPORTED_TAG")!.tag).toBe("marquee");
    expect(imported.report.missing.find((entry) => entry.code === "SHADOW_DOM_UNSUPPORTED")!.tag).toBe("template");
    const cssMessages = imported.report.missing
      .filter((entry) => entry.code === "CSS_PROPERTY_UNSUPPORTED")
      .map((entry) => entry.message)
      .join(" | ");
    expect(cssMessages).toContain("animation");
    expect(cssMessages).toContain("box-shadow");
    expect(imported.report.missing_summary["SCRIPT_NOT_EXECUTED"]).toBe(1);
    expect(imported.report.missing_summary["CSS_PROPERTY_UNSUPPORTED"]).toBe(2);

    // Script/template/iframe/img content is absent from editable layers.
    const allTexts = imported.document.manifest.pages
      .flatMap((page) => page.nodes)
      .map((node) => textOf(node) ?? "")
      .join(" | ");
    expect(allTexts).toContain("Bezpieczny import");
    expect(allTexts).not.toContain("__layoutheroScriptExecuted");
    expect(allTexts).not.toContain("mutated");
    expect(allTexts).not.toContain("Ukryty szablon");
    expect(allTexts).not.toContain("Skrolowany tekst");
  });
});
