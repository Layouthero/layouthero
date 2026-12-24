import { filterAndSortProjects, type ProjectSortMode } from "./projectList.ts";
import {
  resolveProjectMeta,
  type ProjectFolder,
  type ProjectLibraryMeta,
  type ProjectLibrarySnapshot,
  type ProjectSummary,
} from "../storage/index.ts";

/** UX03: sections of /projects. Pure helpers, no React and no storage access. */

export const RECENT_LIMIT = 8;

export type ProjectView =
  | { kind: "all" }
  | { kind: "recent" }
  | { kind: "starred" }
  | { kind: "trash" }
  | { kind: "folder"; folderId: string };

export const ALL_VIEW: ProjectView = { kind: "all" };

export type LibraryProject = ProjectSummary & ProjectLibraryMeta;

/** `?view=` value of a section. "all" is the absence of the parameter. */
export function serializeView(view: ProjectView): string | null {
  switch (view.kind) {
    case "all":
      return null;
    case "recent":
      return "recent";
    case "starred":
      return "starred";
    case "trash":
      return "trash";
    case "folder":
      return `folder:${view.folderId}`;
  }
}

/** Unknown or malformed values fall back to all projects, so a stale link never shows an error. */
export function parseView(value: string | null): ProjectView {
  if (value === "recent") return { kind: "recent" };
  if (value === "starred") return { kind: "starred" };
  if (value === "trash") return { kind: "trash" };
  if (value !== null && value.startsWith("folder:") && value.length > "folder:".length) {
    return { kind: "folder", folderId: value.slice("folder:".length) };
  }
  return ALL_VIEW;
}

/** Tiles (cards) or rows (table). The absence of `?layout=` means tiles. */
export type ProjectLayout = "tiles" | "rows";

export const DEFAULT_LAYOUT: ProjectLayout = "tiles";

export function parseLayout(value: string | null): ProjectLayout {
  return value === "rows" ? "rows" : DEFAULT_LAYOUT;
}

/** `?layout=` value of a layout; null (no parameter) for the default. */
export function serializeLayout(layout: ProjectLayout): string | null {
  return layout === "rows" ? "rows" : null;
}

export function sameView(a: ProjectView, b: ProjectView): boolean {
  return serializeView(a) === serializeView(b);
}

/** Summaries joined with their library fields. A missing row, or a deleted folder, resolves to the defaults. */
export function mergeLibrary(
  summaries: readonly ProjectSummary[],
  library: ProjectLibrarySnapshot | null,
): LibraryProject[] {
  const folderIds = new Set((library?.folders ?? []).map((folder) => folder.id));
  return summaries.map((summary) => ({
    ...summary,
    ...resolveProjectMeta(summary, library?.meta[summary.projectId], folderIds),
  }));
}

function compareRecent(a: LibraryProject, b: LibraryProject): number {
  return (
    b.lastOpenedAt.localeCompare(a.lastOpenedAt) ||
    b.updatedAt.localeCompare(a.updatedAt) ||
    a.title.localeCompare(b.title, "pl", { numeric: true, sensitivity: "base" }) ||
    a.projectId.localeCompare(b.projectId)
  );
}

/** The most recently opened projects, newest first, at most RECENT_LIMIT. */
export function recentProjects(projects: readonly LibraryProject[], limit = RECENT_LIMIT): LibraryProject[] {
  return [...projects].sort(compareRecent).slice(0, limit);
}

export function starredProjects(projects: readonly LibraryProject[]): LibraryProject[] {
  return projects.filter((project) => project.starred);
}

export function projectsInFolder(projects: readonly LibraryProject[], folderId: string): LibraryProject[] {
  return projects.filter((project) => project.folderId === folderId);
}

/** Project count per folder id (folders without projects count 0). */
export function folderCounts(
  projects: readonly LibraryProject[],
  folders: readonly ProjectFolder[],
): Record<string, number> {
  const counts: Record<string, number> = Object.fromEntries(folders.map((folder) => [folder.id, 0]));
  for (const project of projects) {
    if (project.folderId !== null && project.folderId in counts) counts[project.folderId] = (counts[project.folderId] ?? 0) + 1;
  }
  return counts;
}

/**
 * What the grid shows. A non-empty query searches the names of ALL projects, whatever section is
 * selected (the section is a view, the search box is global). Otherwise the section decides:
 * "Ostatnie" keeps last-opened order, every other section uses the chosen sort.
 */
export function visibleProjects(
  projects: readonly LibraryProject[],
  view: ProjectView,
  query: string,
  sort: ProjectSortMode,
): LibraryProject[] {
  if (query.trim().length > 0 && view.kind !== "trash") return filterAndSortProjects(projects, query, sort);
  switch (view.kind) {
    case "recent":
      return recentProjects(projects);
    case "starred":
      return filterAndSortProjects(starredProjects(projects), "", sort);
    case "folder":
      return filterAndSortProjects(projectsInFolder(projects, view.folderId), "", sort);
    case "all":
      return filterAndSortProjects(projects, "", sort);
    // The bin holds projects of its own; none of the projects of the library is in it.
    case "trash":
      return [];
  }
}
