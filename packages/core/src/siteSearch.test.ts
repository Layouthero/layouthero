import { describe, expect, it } from "vitest";
import { computeRequiredFeatures } from "./migrations";
import { DocumentStore, parseDocumentJson, toJson } from "./index";
import { MAX_SITE_URL_CHARS, MAX_WEB_DESCRIPTION_CHARS, MAX_WEB_PATH_CHARS, MAX_WEB_TITLE_CHARS, assignPagePaths, normalizeSite, normalizePageWeb, pagePathsError, pageWebShapeError, reservedWebPath, siteShapeError, siteUrlError, webPathShapeError } from "./siteSearch";
import cases from "./__fixtures__/site-search-cases.json";
import structure from "./__fixtures__/v41-structure/structure.json";

const doc = (extra: Record<string, unknown> = {}, pages?: Record<string, unknown>[]) => ({
  manifest: {
    format_version: 1, document_id: "d1", project_id: "p1", title: "t", created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z", active_branch: null, revision: 1,
    ...(extra.site !== undefined ? { site: extra.site } : {}),
    pages: pages ?? [{ id: "page-1", name: "Page 1", nodes: [], ordered_root_ids: [] }],
  },
  components: [], tokens: [],
});

describe("the shared site search validation cases", () => {
  it("runs every validation case in the TypeScript core", () => {
    for (const case_ of cases.validation) {
      const error = case_.kind === "site" ? siteShapeError(case_.input, case_.context)
        : case_.kind === "page" ? pageWebShapeError(case_.input, case_.context)
        : case_.kind === "url" ? siteUrlError(case_.input, case_.context)
        : case_.kind === "path" ? webPathShapeError(case_.input, case_.context)
        : (() => { throw new Error(`unknown validation case kind ${case_.kind}`); })();
      if (case_.ok) expect(error, `${case_.kind} ${JSON.stringify(case_.input)}`).toBeNull();
      else expect(error, `${case_.kind} ${JSON.stringify(case_.input)}`).toBe(case_.error);
    }
  });
});

describe("assignPagePaths", () => {
  const page = (id: string, name: string, path?: string) => ({ id, name, ...(path !== undefined ? { web: { path } } : {}) });
  it("takes the paths that are set first, without regard to case, and gives the next free number", () => {
    expect(assignPagePaths([page("page-1", "Home"), page("page-2", "About"), page("page-3", "About", "ABOUT")])).toEqual(["index", "about-2", "ABOUT"]);
    expect(assignPagePaths([page("page-1", "Home"), page("page-2", "About", "custom"), page("page-3", "About")])).toEqual(["index", "custom", "about"]);
  });
  it("gives a reserved name a -page suffix, and index only to the first page", () => {
    expect(assignPagePaths([page("page-1", "Home"), page("page-2", "Assets"), page("page-3", "Sitemap"), page("page-4", "Assets"), page("page-5", "Index")])).toEqual(["index", "assets-page", "sitemap-page", "assets-page-2", "index-page"]);
  });
  it("checks the assigned paths the way SetPageWeb does", () => {
    expect(pagePathsError(["index", "about"], [page("page-1", "Home"), page("page-2", "About")])).toBeNull();
    expect(pagePathsError(["index", "assets"], [page("page-1", "Home"), page("page-2", "Assets")])).toContain("export writes itself");
    expect(pagePathsError(["index", "index"], [page("page-1", "Home"), page("page-2", "About")])).toContain("belongs to the first page");
    expect(pagePathsError(["home", "about"], [page("page-1", "Home"), page("page-2", "About")])).toContain("the first page must use 'index'");
  });
});

describe("site and page web fields", () => {
  it("accepts a good address and stores it without a trailing slash", () => {
    expect(siteUrlError("https://example.com/")).toBeNull();
    expect(siteUrlError("https://example.com/folder/")).toBeNull();
    expect(normalizeSite({ url: "https://example.com/" })).toEqual({ url: "https://example.com" });
    expect(normalizeSite({ url: "https://example.com/folder/" })).toEqual({ url: "https://example.com/folder" });
    expect(siteUrlError("https://example.com/folder//")).toBeNull();
  });

  it("checks the host, the port and the folder of an address", () => {
    for (const good of ["https://exämple.com:443/folder", "https://example.com:65535", "https://example.com/%20a"]) expect(siteUrlError(good), good).toBeNull();
    for (const bad of ["https://exa\"mple", "https://a..b", "https://-", "https://:443", "https://-a.com", "https://a-.com"]) expect(siteUrlError(bad), bad).toContain("invalid host");
    for (const bad of ["https://example.com:0", "https://example.com:65536", "https://example.com:abc", "https://example.com:"]) expect(siteUrlError(bad), bad).toContain("invalid port");
    for (const bad of ["https://x/<b>", "https://x/a//b", "https://x/./a", "https://x/../a", "https://x/%2", "https://x/%zz"]) expect(siteUrlError(bad), bad).not.toBeNull();
  });

  it("refuses addresses that are not https, have no host, or carry query, hash or credentials", () => {
    for (const bad of ["http://example.com", "https://", "https://example.com?x=1", "https://example.com#top", "https://user@example.com", "https://user:pass@example.com", "https://exa mple.com", "ftp://example.com", "https://example.com\\x"]) {
      expect(siteUrlError(bad), bad).not.toBeNull();
    }
    expect(siteUrlError("https://" + "a".repeat(200))).not.toBeNull();
    expect(MAX_SITE_URL_CHARS).toBe(200);
  });

  it("refuses unknown keys, a false hidden and a bad icon", () => {
    expect(siteShapeError({ hidden: false }, "manifest.site")).not.toBeNull();
    expect(siteShapeError({ other: [] }, "manifest.site")).not.toBeNull();
    expect(siteShapeError({ icon: { asset_ref: "" } }, "manifest.site")).not.toBeNull();
    expect(siteShapeError({ icon: { asset_ref: "aa", extra: 1 } }, "manifest.site")).not.toBeNull();
    expect(siteShapeError({ url: "https://example.com", icon: { asset_ref: "aa" }, hidden: true }, "manifest.site")).toBeNull();
    expect(normalizeSite({ hidden: false } as never)).toBeUndefined();
    expect(normalizeSite({})).toBeUndefined();
  });

  it("checks page web shapes and lengths", () => {
    expect(pageWebShapeError({ path: "about", title: "About", description: "d", image: { asset_ref: "bb" }, hidden: true }, "web")).toBeNull();
    expect(pageWebShapeError({ image: { node_id: "frame-1" } }, "web")).toBeNull();
    expect(pageWebShapeError({ image: { asset_ref: "bb", node_id: "frame-1" } }, "web")).not.toBeNull();
    expect(pageWebShapeError({ image: {} }, "web")).not.toBeNull();
    expect(pageWebShapeError({ title: "x".repeat(MAX_WEB_TITLE_CHARS + 1) }, "web")).not.toBeNull();
    expect(pageWebShapeError({ description: "x".repeat(MAX_WEB_DESCRIPTION_CHARS + 1) }, "web")).not.toBeNull();
    expect(pageWebShapeError({ title: "  About  " }, "web")).toBeNull();
    expect(pageWebShapeError({ title: "A\nB" }, "web")).toContain("control characters");
    expect(pageWebShapeError({ description: "A\tB" }, "web")).toContain("control characters");
    expect(pageWebShapeError({ title: ` ${"x".repeat(MAX_WEB_TITLE_CHARS)} ` }, "web")).toBeNull();
    expect(normalizePageWeb({ title: "  About  " })).toEqual({ title: "About" });
    expect(normalizePageWeb({ title: "   " })).toBeUndefined();
    expect(normalizePageWeb({ description: "  " })).toBeUndefined();
    expect(pageWebShapeError({ hidden: false }, "web")).not.toBeNull();
    expect(pageWebShapeError({ slug: "about" }, "web")).not.toBeNull();
    expect(normalizePageWeb({ hidden: false } as never)).toBeUndefined();
    expect(normalizePageWeb({ path: "about" })).toEqual({ path: "about" });
  });

  it("checks path shape", () => {
    expect(webPathShapeError("about-us_1.2", "web.path")).toBeNull();
    expect(webPathShapeError("con", "web.path")).toContain("Windows device name");
    expect(webPathShapeError("COM1", "web.path")).toContain("Windows device name");
    expect(webPathShapeError("about.html", "web.path")).toContain("write the name without .html");
    expect(webPathShapeError("about.htm", "web.path")).toContain("write the name without .html");
    expect(webPathShapeError("about.", "web.path")).toContain("cannot end in '.'");
    for (const bad of ["", "..", ".hidden", "a/b", "a b", "a?b", "-".repeat(MAX_WEB_PATH_CHARS + 1)]) {
      expect(webPathShapeError(bad, "web.path"), bad).not.toBeNull();
    }
    expect(webPathShapeError(42, "web.path")).not.toBeNull();
  });

  it("reserves names the export writes itself", () => {
    for (const reserved of ["assets", "fonts", "manifest", "styles", "tailwind", "tokens", "package", "sitemap", "robots", "readme", "ASSETS"]) {
      expect(reservedWebPath(reserved), reserved).toBe(true);
    }
    expect(reservedWebPath("about")).toBe(false);
    expect(reservedWebPath("index")).toBe(false);
  });

  it("names the feature only when a site or a page web is present", () => {
    expect(computeRequiredFeatures(doc({ site: { url: "https://example.com" } }))).toContain("site.search.1");
    expect(computeRequiredFeatures(doc({ site: { hidden: true } }))).toContain("site.search.1");
    expect(computeRequiredFeatures(doc({}, [{ id: "page-1", name: "P", nodes: [], ordered_root_ids: [], web: { title: "T" } }]))).toContain("site.search.1");
    expect(computeRequiredFeatures(doc({ site: {} }))).not.toContain("site.search.1");
    expect(computeRequiredFeatures(doc())).not.toContain("site.search.1");
  });

  it("keeps site and web through parse and toJson, and an old file keeps its bytes", () => {
    const withFields = parseDocumentJson(JSON.stringify(doc({ site: { url: "https://example.com/", hidden: true } }, [
      { id: "page-1", name: "Home", nodes: [], ordered_root_ids: [], web: { path: "index", title: "Home" } },
    ])));
    expect(withFields.ok, withFields.ok ? "" : withFields.error.message).toBe(true);
    if (withFields.ok) {
      const json = toJson(withFields.value);
      expect(json).toContain('"site":{"hidden":true,"url":"https://example.com"}');
      expect(json).toContain('"web":{"path":"index","title":"Home"}');
    }
    const old = parseDocumentJson(JSON.stringify(structure));
    expect(old.ok, old.ok ? "" : old.error.message).toBe(true);
    if (old.ok) {
      const json = toJson(old.value);
      expect(json).not.toContain('"site"');
      expect(json).not.toContain('"web"');
      expect(parseDocumentJson(json).ok).toBe(true);
    }
  });

  it("carries site and web through undo and redo", () => {
    const parsed = parseDocumentJson(JSON.stringify(doc()));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const store = new DocumentStore({ document: parsed.value });
    store.applyBatch({ expected_revision: store.current.manifest.revision, operations: [{ kind: "SetSite", patch: { url: "https://example.com" } }] });
    expect(store.current.manifest.site).toEqual({ url: "https://example.com" });
    expect(store.current.manifest.pages[0]!.web).toEqual({ path: "index" });
    expect(store.undo().ok).toBe(true);
    expect(store.current.manifest.site).toBeUndefined();
    expect(store.current.manifest.pages[0]!.web).toBeUndefined();
    expect(store.redo().ok).toBe(true);
    expect(store.current.manifest.site).toEqual({ url: "https://example.com" });
  });

  it("refuses a bad site or web in a file", () => {
    expect(parseDocumentJson(JSON.stringify(doc({ site: { url: "http://example.com" } }))).ok).toBe(false);
    expect(parseDocumentJson(JSON.stringify(doc({}, [{ id: "page-1", name: "P", nodes: [], ordered_root_ids: [], web: { path: "a/b" } }]))).ok).toBe(false);
  });
});
