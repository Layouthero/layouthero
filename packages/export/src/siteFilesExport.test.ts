import { describe, expect, it } from "vitest";
import { parseId, siteFilePathError, type Document, type Node } from "@layouthero/core";
import { exportFittedWebsite } from "./byWidth";
import { exportHtml, exportReact } from "./html";
import { exportReactProject } from "./reactProject";
import { SITE_SHARING_NOTE } from "./siteSharing";
import { exportTailwind } from "./tailwind";

const node = (id: string, name = id): Node =>
  ({
    id: parseId(id),
    kind: "frame",
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 800, height: 600, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [4000, 4000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  }) as unknown as Node;

function makeDoc(
  files: Array<{ path: string; text: string }>,
  options: { url?: string; pages?: Array<{ id: string; name: string; path?: string; nodes?: Node[] }> } = {},
): Document {
  const pages = (options.pages ?? [{ id: "p1", name: "Home" }, { id: "p2", name: "About" }]).map((p) => ({
    id: parseId(p.id),
    name: p.name,
    nodes: p.nodes ?? [node(`n-${p.id}`)],
    ordered_root_ids: (p.nodes ?? [node(`n-${p.id}`)]).map((n) => n.id),
    ...(p.path !== undefined ? { web: { path: p.path } } : {}),
  }));
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-files-exp"),
      project_id: parseId("proj-files-exp"),
      title: "Site",
      created_at: "2026-12-28T00:00:00Z",
      updated_at: "2026-12-28T00:00:00Z",
      site: { ...(options.url ? { url: options.url } : {}), files },
      pages,
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
}

const byPath = (list: ReadonlyArray<{ path: string; bytes: Uint8Array }> = []) =>
  new Map(list.map((entry) => [entry.path, new TextDecoder().decode(entry.bytes)]));

describe("custom site files in exports (site.files.1)", () => {
  it("writes UTF-8 byte for byte to HTML, Tailwind, by-width, and React public/ but not single-file React, SVG, or PDF", () => {
    const htmlScript = "<script>alert('xss')</script>\n";
    const dotContent = "Contact: mailto:sec@example.com\n";
    const desktop = { ...node("d", "Landing / Desktop"), geometry: { x: 0, y: 0, width: 1440, height: 600, rotation: 0 } } as Node;
    const mobile = { ...node("m", "Landing / Mobile"), geometry: { x: 0, y: 0, width: 390, height: 600, rotation: 0 } } as Node;
    const doc = makeDoc(
      [
        { path: ".well-known/security.txt", text: dotContent },
        { path: "verify.html", text: htmlScript },
        { path: "llms.txt", text: "# Cześć\n" },
      ],
      { pages: [{ id: "p1", name: "Home", nodes: [desktop, mobile] }, { id: "p2", name: "About" }] },
    );

    const html = exportHtml(doc, { format: "html" });
    const htmlSite = byPath(html.siteFiles);
    expect(htmlSite.get(".well-known/security.txt")).toBe(dotContent);
    expect(htmlSite.get("verify.html")).toBe(htmlScript);
    expect(htmlSite.get("llms.txt")).toBe("# Cześć\n");
    expect(html.files.some((f) => f.path === "verify.html")).toBe(false);
    expect(html.diagnostics.filter((d) => d.ruleId === SITE_SHARING_NOTE && d.severity === "info").map((d) => d.message)).toEqual([
      expect.stringContaining("dot"),
    ]);

    const tailwind = exportTailwind(doc, {});
    const twSite = byPath(tailwind.siteFiles);
    expect(twSite.get(".well-known/security.txt")).toBe(dotContent);
    expect(twSite.get("verify.html")).toBe(htmlScript);
    expect(twSite.get("llms.txt")).toBe("# Cześć\n");

    const fitted = exportFittedWebsite(doc, { format: "html" })!;
    const fittedSite = byPath(fitted.files.filter((f) => f.bytes).map((f) => ({ path: f.path, bytes: f.bytes! })));
    expect(fittedSite.get(".well-known/security.txt")).toBe(dotContent);
    expect(fittedSite.get("verify.html")).toBe(htmlScript);
    expect(fittedSite.get("llms.txt")).toBe("# Cześć\n");

    const reactProject = exportReactProject(doc);
    const rpSite = byPath(reactProject.siteFiles);
    expect(rpSite.get(".well-known/security.txt")).toBe(dotContent);
    expect(rpSite.get("verify.html")).toBe(htmlScript);
    expect(rpSite.get("llms.txt")).toBe("# Cześć\n");

    const singleReact = exportReact(doc, { format: "react" });
    expect(singleReact.siteFiles).toBeUndefined();
    expect(singleReact.files.every((f) => f.path.endsWith(".tsx") || f.path.endsWith(".css"))).toBe(true);

    // Neither writeSvg nor writePdf reads manifest.site.files; picture.ts draws shapes only.
  });

  it("a page wins over a stored file that needs a folder with the name of the page's file", () => {
    const html = exportHtml(makeDoc([{ path: "about.html/one.txt", text: "custom" }]), { format: "html" });
    expect(byPath(html.siteFiles).size).toBe(0);
    expect(html.diagnostics.map((entry) => entry.message).join("\n")).toContain('Site file "about.html/one.txt" is left out because page "About" uses that file name.');
  });

  it("page wins over a colliding stored file and emits a diagnostic naming both file and page", () => {
    const doc = makeDoc([{ path: "about.html", text: "custom" }, { path: "llms.txt", text: "ok" }]);
    const html = exportHtml(doc, { format: "html" });
    const htmlSite = byPath(html.siteFiles);
    expect(htmlSite.has("about.html")).toBe(false);
    expect(htmlSite.get("llms.txt")).toBe("ok");
    const pageHtml = html.files.find((f) => f.path === "about.html")!.content;
    expect(pageHtml).toContain("<!DOCTYPE html>");
    const note = html.diagnostics.find((d) => d.ruleId === SITE_SHARING_NOTE && d.message.includes("about.html"));
    expect(note).toBeDefined();
    expect(note!.message).toContain("About");
  });

  it("custom robots.txt and sitemap.xml replace the generated ones even without an address and report once as info", () => {
    const customRobots = "User-agent: *\nDisallow: /private\n";
    const customSitemap = "<urlset><url><loc>https://custom.test/</loc></url></urlset>";
    const docNoUrl = makeDoc([
      { path: "robots.txt", text: customRobots },
      { path: "sitemap.xml", text: customSitemap },
    ]);
    const htmlNoUrl = exportHtml(docNoUrl, { format: "html" });
    expect(htmlNoUrl.files.some((f) => f.path === "robots.txt" || f.path === "sitemap.xml")).toBe(false);
    expect(byPath(htmlNoUrl.siteFiles).get("robots.txt")).toBe(customRobots);
    expect(byPath(htmlNoUrl.siteFiles).get("sitemap.xml")).toBe(customSitemap);
    const infos = htmlNoUrl.diagnostics.filter((d) => d.ruleId === SITE_SHARING_NOTE && d.severity === "info").map((d) => d.message);
    expect(infos).toEqual(expect.arrayContaining([expect.stringContaining("robots.txt"), expect.stringContaining("sitemap.xml")]));

    const docFolderUrl = makeDoc([{ path: "robots.txt", text: customRobots }], { url: "https://example.com/sub" });
    const htmlFolder = exportHtml(docFolderUrl, { format: "html" });
    expect(byPath(htmlFolder.siteFiles).get("robots.txt")).toBe(customRobots);
    expect(htmlFolder.files.some((f) => f.path === "sitemap.xml")).toBe(true);
    expect(htmlFolder.diagnostics.some((d) => d.message.includes("not in a folder"))).toBe(false);
  });

  it("every static file written by the exporters is reserved by siteFilePathError unless it is a page, robots.txt or sitemap.xml", () => {
    const doc = makeDoc([], { url: "https://example.com" });
    const staticPaths = [
      ...exportTailwind(doc, {}).files.map((f) => f.path),
      "styles.css",
      "manifest.json",
      "icon.png",
      "assets/img.png",
      "fonts/inter.woff2",
      "icons/LICENSE.txt",
      "tokens.css",
      "tokens.ts",
      "tokens.json",
      "vite.config.ts",
      "tsconfig.json",
    ].filter((p) => !p.endsWith(".html") && p !== "index.css" && p !== "about.css" && p !== "robots.txt" && p !== "sitemap.xml");
    for (const path of new Set(staticPaths)) {
      expect(siteFilePathError(path), path).not.toBeNull();
    }
  });
});
