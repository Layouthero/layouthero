// UX03: sections of /projects: sorting, filtering and URL state are pure and tested without React.
import { describe, expect, it } from "vitest";
import type { ProjectFolder, ProjectLibrarySnapshot, ProjectSummary } from "../storage/index.ts";
import {
  RECENT_LIMIT,
  folderCounts,
  mergeLibrary,
  parseLayout,
  parseView,
  serializeLayout,
  recentProjects,
  serializeView,
  starredProjects,
  visibleProjects,
} from "./projectLibrary.ts";

function summary(id: string, title: string, updatedAt: string): ProjectSummary {
  return {
    projectId: id,
    documentId: `doc-${id}`,
    title,
    formatVersion: { major: 1, minor: 0 } as ProjectSummary["formatVersion"],
    revision: 1,
    documentRevision: 1,
    writerTabId: "t",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt,
    byteLength: 10,
  };
}

const folders: ProjectFolder[] = [
  { id: "f1", name: "Klienci", createdAt: "2026-12-01T00:00:00.000Z", order: 0 },
  { id: "f2", name: "Wewnętrzne", createdAt: "2026-12-02T00:00:00.000Z", order: 1 },
];

function meta(rows: Record<string, { starred?: boolean; folderId?: string | null; lastOpenedAt: string }>): ProjectLibrarySnapshot {
  return {
    folders,
    meta: Object.fromEntries(
      Object.entries(rows).map(([projectId, row]) => [
        projectId,
        { schemaVersion: 1 as const, projectId, starred: row.starred ?? false, folderId: row.folderId ?? null, lastOpenedAt: row.lastOpenedAt },
      ]),
    ),
  };
}

const base = [
  summary("a", "Żółć kampania", "2026-12-01T00:00:00.000Z"),
  summary("b", "Baner wiosna", "2026-12-05T00:00:00.000Z"),
  summary("c", "Cennik", "2026-12-03T00:00:00.000Z"),
  summary("d", "Dashboard", "2026-12-04T00:00:00.000Z"),
];

describe("mergeLibrary", () => {
  it("applies defaults for projects with no row and ignores a folder that no longer exists", () => {
    const merged = mergeLibrary(base, meta({ a: { starred: true, folderId: "f1", lastOpenedAt: "2026-12-09T00:00:00.000Z" }, b: { folderId: "gone", lastOpenedAt: "2026-12-08T00:00:00.000Z" } }));
    expect(merged.find((p) => p.projectId === "a")).toMatchObject({ starred: true, folderId: "f1", lastOpenedAt: "2026-12-09T00:00:00.000Z" });
    expect(merged.find((p) => p.projectId === "b")?.folderId).toBeNull();
    expect(merged.find((p) => p.projectId === "c")).toMatchObject({ starred: false, folderId: null, lastOpenedAt: "2026-12-03T00:00:00.000Z" });
    expect(mergeLibrary(base, null).every((p) => !p.starred && p.folderId === null)).toBe(true);
  });
});

describe("Ostatnie", () => {
  it("sorts by last opened, newest first, and keeps at most 8", () => {
    const many = Array.from({ length: 12 }, (_, i) => summary(`p${i}`, `Projekt ${i}`, "2026-12-01T00:00:00.000Z"));
    const rows = Object.fromEntries(many.map((p, i) => [p.projectId, { lastOpenedAt: `2026-12-${String(10 + i).padStart(2, "0")}T00:00:00.000Z` }]));
    const recent = recentProjects(mergeLibrary(many, meta(rows)));
    expect(recent).toHaveLength(RECENT_LIMIT);
    expect(recent.map((p) => p.projectId)).toEqual(["p11", "p10", "p9", "p8", "p7", "p6", "p5", "p4"]);
  });

  it("opening beats editing: a project opened later outranks one only updated later", () => {
    const merged = mergeLibrary(base, meta({ a: { lastOpenedAt: "2026-12-20T00:00:00.000Z" }, b: { lastOpenedAt: "2026-12-06T00:00:00.000Z" } }));
    expect(recentProjects(merged, 2).map((p) => p.projectId)).toEqual(["a", "b"]);
  });

  it("breaks ties by updatedAt, then title, then id (stable)", () => {
    const same = "2026-12-10T00:00:00.000Z";
    const merged = mergeLibrary(
      [summary("x2", "Ala", "2026-12-01T00:00:00.000Z"), summary("x1", "Ala", "2026-12-01T00:00:00.000Z"), summary("y", "Zeta", "2026-12-02T00:00:00.000Z")],
      meta({ x1: { lastOpenedAt: same }, x2: { lastOpenedAt: same }, y: { lastOpenedAt: same } }),
    );
    expect(recentProjects(merged).map((p) => p.projectId)).toEqual(["y", "x1", "x2"]);
  });
});

describe("visibleProjects", () => {
  const merged = mergeLibrary(
    base,
    meta({
      a: { starred: true, folderId: "f1", lastOpenedAt: "2026-12-09T00:00:00.000Z" },
      b: { folderId: "f1", lastOpenedAt: "2026-12-08T00:00:00.000Z" },
      c: { starred: true, lastOpenedAt: "2026-12-07T00:00:00.000Z" },
      d: { lastOpenedAt: "2026-12-06T00:00:00.000Z" },
    }),
  );
  const ids = (list: readonly { projectId: string }[]) => list.map((p) => p.projectId);

  it("all, starred and folder views, each sorted by the chosen sort", () => {
    expect(ids(visibleProjects(merged, { kind: "all" }, "", "updated-desc"))).toEqual(["b", "d", "c", "a"]);
    expect(ids(visibleProjects(merged, { kind: "all" }, "", "title-asc"))).toEqual(["b", "c", "d", "a"]);
    expect(ids(visibleProjects(merged, { kind: "starred" }, "", "title-asc"))).toEqual(["c", "a"]);
    expect(ids(visibleProjects(merged, { kind: "folder", folderId: "f1" }, "", "title-desc"))).toEqual(["a", "b"]);
    expect(ids(visibleProjects(merged, { kind: "folder", folderId: "f2" }, "", "title-asc"))).toEqual([]);
    expect(ids(visibleProjects(merged, { kind: "recent" }, "", "title-asc"))).toEqual(["a", "b", "c", "d"]);
    expect(starredProjects(merged)).toHaveLength(2);
  });

  it("search filters the names of ALL projects whatever the section is, ignoring case and diacritics", () => {
    expect(ids(visibleProjects(merged, { kind: "starred" }, "baner", "title-asc"))).toEqual(["b"]);
    expect(ids(visibleProjects(merged, { kind: "folder", folderId: "f2" }, "ZOLC", "title-asc"))).toEqual(["a"]);
    expect(ids(visibleProjects(merged, { kind: "recent" }, "  das  ", "title-asc"))).toEqual(["d"]);
    expect(visibleProjects(merged, { kind: "all" }, "nie ma takiego", "title-asc")).toEqual([]);
  });
});

describe("folderCounts", () => {
  it("counts projects per folder, empty folders as 0", () => {
    const merged = mergeLibrary(base, meta({ a: { folderId: "f1", lastOpenedAt: "x" }, b: { folderId: "f1", lastOpenedAt: "x" } }));
    expect(folderCounts(merged, folders)).toEqual({ f1: 2, f2: 0 });
  });
});

describe("view URL state", () => {
  it("round-trips recent, starred and folder:<id>; unknown values mean all", () => {
    for (const value of ["recent", "starred", "folder:abc-123"]) {
      expect(serializeView(parseView(value))).toBe(value);
    }
    expect(serializeView({ kind: "all" })).toBeNull();
    for (const bad of [null, "", "folder:", "folders", "RECENT", "x"]) expect(parseView(bad)).toEqual({ kind: "all" });
  });
});

describe("layout URL state (Z8)", () => {
  it("parses ?layout= and falls back to tiles for anything else", () => {
    expect(parseLayout("rows")).toBe("rows");
    expect(parseLayout("tiles")).toBe("tiles");
    expect(parseLayout(null)).toBe("tiles");
    expect(parseLayout("grid")).toBe("tiles");
  });

  it("omits the default from the URL", () => {
    expect(serializeLayout("tiles")).toBeNull();
    expect(serializeLayout("rows")).toBe("rows");
  });
});
