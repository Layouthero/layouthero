import { describe, expect, it } from "vitest";
import type { ProjectSummary } from "../storage/index.ts";
import {
  filterAndSortProjects,
  PROJECT_SORT_OPTIONS,
  type ProjectSortMode,
} from "./projectList.ts";

function summary(
  projectId: string,
  title: string,
  updatedAt: string,
): ProjectSummary {
  return {
    projectId,
    documentId: `doc-${projectId}`,
    title,
    formatVersion: 1,
    revision: 1,
    documentRevision: 1,
    writerTabId: "tab-test",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt,
    byteLength: 100,
  };
}

describe("project list search and sorting", () => {
  const fixtures = [
    summary("p1", "Żółty żółw", "2026-12-10T12:00:00.000Z"),
    summary("p2", "Projekt 10", "2026-12-12T12:00:00.000Z"),
    summary("p3", "Projekt 2", "2026-12-11T12:00:00.000Z"),
    summary("p4", "Łódzka aplikacja", "2026-12-09T12:00:00.000Z"),
  ];

  it("filters titles case-insensitively and ignores Polish diacritics", () => {
    expect(filterAndSortProjects(fixtures, "ZOLW", "updated-desc").map((item) => item.projectId)).toEqual(["p1"]);
    expect(filterAndSortProjects(fixtures, "lodzka", "updated-desc").map((item) => item.projectId)).toEqual(["p4"]);
    expect(filterAndSortProjects(fixtures, "  projekt ", "updated-desc").map((item) => item.projectId)).toEqual(["p2", "p3"]);
    expect(filterAndSortProjects(fixtures, "brak", "updated-desc")).toEqual([]);
  });

  it("sorts by updated date and by Polish title order without mutating input", () => {
    const original = fixtures.map((item) => item.projectId);
    expect(filterAndSortProjects(fixtures, "", "updated-desc").map((item) => item.projectId)).toEqual(["p2", "p3", "p1", "p4"]);
    expect(filterAndSortProjects(fixtures, "", "title-asc").map((item) => item.title)).toEqual([
      "Łódzka aplikacja",
      "Projekt 2",
      "Projekt 10",
      "Żółty żółw",
    ]);
    expect(filterAndSortProjects(fixtures, "", "title-desc").map((item) => item.title)).toEqual([
      "Żółty żółw",
      "Projekt 10",
      "Projekt 2",
      "Łódzka aplikacja",
    ]);
    expect(fixtures.map((item) => item.projectId)).toEqual(original);
  });

  it("uses a deterministic tie-breaker for equal dates and titles", () => {
    const tied = [
      summary("b", "Same", "2026-12-12T12:00:00.000Z"),
      summary("a", "Same", "2026-12-12T12:00:00.000Z"),
    ];
    expect(filterAndSortProjects(tied, "", "updated-desc").map((item) => item.projectId)).toEqual(["a", "b"]);
  });

  it("exposes Polish sort options", () => {
    expect(PROJECT_SORT_OPTIONS.map((option) => option.value as ProjectSortMode)).toEqual([
      "updated-desc",
      "title-asc",
      "title-desc",
    ]);
    expect(PROJECT_SORT_OPTIONS.map((option) => option.label)).toEqual([
      "Ostatnio zmienione",
      "Nazwa: A–Z",
      "Nazwa: Z–A",
    ]);
  });
});
