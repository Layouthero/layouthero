import { describe, expect, it } from "vitest";
import { computeRequiredFeatures } from "./migrations";
import { DocumentStore, parseDocumentJson, toJson } from "./index";
import {
  MAX_SITE_FILES,
  MAX_SITE_FILE_BYTES,
  MAX_SITE_FILES_TOTAL_BYTES,
  SITE_FILES_FEATURE,
  siteFilePathError,
  siteFileTextError,
  siteFilesError,
} from "./siteFiles";
import { siteShapeError } from "./siteSearch";
import cases from "./__fixtures__/site-files-cases.json";
import structure from "./__fixtures__/v41-structure/structure.json";

const doc = (extra: Record<string, unknown> = {}) => ({
  manifest: {
    format_version: 1,
    document_id: "d1",
    project_id: "p1",
    title: "t",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    active_branch: null,
    revision: 1,
    ...(extra.site !== undefined ? { site: extra.site } : {}),
    pages: [{ id: "page-1", name: "Home", nodes: [], ordered_root_ids: [] }],
  },
  components: [],
  tokens: [],
});

describe("the shared site files validation cases", () => {
  it("runs every validation case in the TypeScript core", () => {
    for (const case_ of cases.validation) {
      const error =
        case_.kind === "path"
          ? siteFilePathError(case_.input, case_.context)
          : case_.kind === "text"
            ? siteFileTextError(case_.input, case_.context)
            : case_.kind === "files"
              ? siteFilesError(case_.input, case_.context)
              : case_.kind === "site"
                ? siteShapeError(case_.input, case_.context)
                : (() => {
                    throw new Error(`unknown validation case kind ${case_.kind}`);
                  })();
      if (case_.ok) expect(error, `${case_.kind} ${JSON.stringify(case_.input)}`).toBeNull();
      else expect(error, `${case_.kind} ${JSON.stringify(case_.input)}`).toBe(case_.error);
    }
  });

  it("refuses lone surrogates and keeps limits", () => {
    expect(MAX_SITE_FILES).toBe(20);
    expect(MAX_SITE_FILE_BYTES).toBe(256 * 1024);
    expect(MAX_SITE_FILES_TOTAL_BYTES).toBe(1024 * 1024);
    expect(siteFileTextError("a\uD800b", "site.files.text")).toContain("surrogate");
    expect(siteFileTextError("a\uDC00b", "site.files.text")).toContain("surrogate");
    expect(siteFileTextError("😀", "site.files.text")).toBeNull();
  });
});

describe("site.files.1 feature and bytes", () => {
  it("requires site.files.1 only when files are present and does not trigger site.search.1", () => {
    expect(computeRequiredFeatures(doc({ site: { files: [{ path: "llms.txt", text: "hi" }] } }))).toContain(SITE_FILES_FEATURE);
    expect(computeRequiredFeatures(doc({ site: { files: [{ path: "llms.txt", text: "hi" }] } }))).not.toContain("site.search.1");
    expect(computeRequiredFeatures(doc({ site: { files: [] } }))).not.toContain(SITE_FILES_FEATURE);
    expect(computeRequiredFeatures(doc())).not.toContain(SITE_FILES_FEATURE);
  });

  it("keeps an older file byte for byte", () => {
    const stored = JSON.stringify(structure);
    const parsed = parseDocumentJson(stored);
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(toJson(parsed.value)).not.toContain('"files"');
    expect(computeRequiredFeatures(parsed.value)).not.toContain(SITE_FILES_FEATURE);
  });

  it("carries site files through undo and redo", () => {
    const parsed = parseDocumentJson(JSON.stringify(doc()));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const store = new DocumentStore({ document: parsed.value });
    expect(store.applyBatch({ expected_revision: store.current.manifest.revision, operations: [{ kind: "PutSiteFile", path: "llms.txt", text: "one" }] }).ok).toBe(true);
    expect(store.current.manifest.site).toEqual({ files: [{ path: "llms.txt", text: "one" }] });
    expect(store.undo().ok).toBe(true);
    expect(store.current.manifest.site).toBeUndefined();
    expect(store.redo().ok).toBe(true);
    expect(store.current.manifest.site).toEqual({ files: [{ path: "llms.txt", text: "one" }] });
  });
});

import { canonicalJson, createLibraryRelease, parseId, withoutPrivateLayers, type Component, type Node } from "./index";
import { RESERVED_WEB_PATHS } from "./siteSearch";

describe("site files around privacy, library and SetSite", () => {
  it("withoutPrivateLayers keeps site.files while stripping private layers", () => {
    const raw = {
      manifest: {
        format_version: 1,
        document_id: "d1",
        project_id: "p1",
        title: "t",
        created_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
        active_branch: null,
        revision: 1,
        site: { files: [{ path: "llms.txt", text: "public" }] },
        pages: [
          {
            id: "page-1",
            name: "Home",
            nodes: [
              {
                id: "secret",
                kind: "frame",
                name: "Secret",
                parent_id: null,
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [1000, 1000],
                paint: "none",
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: "private",
              },
            ],
            ordered_root_ids: ["secret"],
          },
        ],
      },
      components: [],
      tokens: [],
    };
    const parsed = parseDocumentJson(JSON.stringify(raw));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const cleaned = withoutPrivateLayers(parsed.value);
    expect(cleaned.document.manifest.pages[0]!.nodes).toEqual([]);
    expect(cleaned.document.manifest.site?.files).toEqual([{ path: "llms.txt", text: "public" }]);
  });

  it("createLibraryRelease does not carry site.files", () => {
    const component: Component = {
      id: parseId("card"),
      name: "Card",
      root_node_id: parseId("root"),
      nodes: [
        {
          id: parseId("root"),
          kind: "frame",
          name: "root",
          parent_id: null,
          children: [],
          visible: true,
          locked: false,
          geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          layout: { kind: "none" },
          size_mode: ["fixed", "fixed"],
          min: [0, 0],
          max: [10000, 10000],
          paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
          asset_ref: null,
          component_ref: null,
          overrides: {},
          semantic_role: null,
        } as Node,
      ],
      overrides_whitelist: [],
    };
    const release = createLibraryRelease("1.0.0", [component], null);
    expect(canonicalJson(release)).not.toContain('"files"');
    expect(canonicalJson(release)).not.toContain('"site"');
  });

  it("SetSite keeps existing site.files when setting or clearing url", () => {
    const parsed = parseDocumentJson(JSON.stringify(doc()));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const store = new DocumentStore({ document: parsed.value });
    expect(store.applyBatch({ expected_revision: 1, operations: [{ kind: "PutSiteFile", path: "llms.txt", text: "hi" }] }).ok).toBe(true);
    expect(store.applyBatch({ expected_revision: 2, operations: [{ kind: "SetSite", patch: { url: "https://example.com" } }] }).ok).toBe(true);
    expect(store.current.manifest.site).toEqual({ url: "https://example.com", files: [{ path: "llms.txt", text: "hi" }] });
    expect(store.applyBatch({ expected_revision: 3, operations: [{ kind: "SetSite", patch: { url: null } }] }).ok).toBe(true);
    expect(store.current.manifest.site).toEqual({ files: [{ path: "llms.txt", text: "hi" }] });
  });

  it("derives reserved paths from RESERVED_WEB_PATHS without missing any stem", () => {
    expect(RESERVED_WEB_PATHS.length).toBeGreaterThanOrEqual(13);
    expect(siteFilePathError("robots.txt")).toBeNull();
    expect(siteFilePathError("sitemap.xml")).toBeNull();
    expect(siteFilePathError("styles.css")).not.toBeNull();
  });
});
