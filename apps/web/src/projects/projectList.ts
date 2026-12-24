import type { MessageKey } from "../i18n/pl.ts";
import type { ProjectSummary } from "../storage/index.ts";

export type ProjectSortMode = "updated-desc" | "title-asc" | "title-desc";

/** `label` is the Polish default; the UI renders `labelKey` through the catalog. Stored values stay `value`. */
export const PROJECT_SORT_OPTIONS: readonly { value: ProjectSortMode; label: string; labelKey: MessageKey }[] = [
  { value: "updated-desc", label: "Ostatnio zmienione", labelKey: "projects.sort.updatedDesc" },
  { value: "title-asc", label: "Nazwa: A–Z", labelKey: "projects.sort.titleAsc" },
  { value: "title-desc", label: "Nazwa: Z–A", labelKey: "projects.sort.titleDesc" },
];

function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ł/g, "l");
}

function compareTitles(a: string, b: string): number {
  return a.localeCompare(b, "pl", { numeric: true, sensitivity: "base" });
}

/**
 * Filter and sort durable project summaries for the local project list.
 * Search matches project titles case- and diacritic-insensitively.
 */
export function filterAndSortProjects<T extends ProjectSummary>(
  summaries: readonly T[],
  query: string,
  sort: ProjectSortMode,
): T[] {
  const needle = normalizeText(query.trim());
  const filtered = needle.length === 0
    ? [...summaries]
    : summaries.filter((summary) => normalizeText(summary.title).includes(needle));

  filtered.sort((a, b) => {
    if (sort === "title-asc" || sort === "title-desc") {
      const titleOrder = compareTitles(a.title, b.title);
      if (titleOrder !== 0) return sort === "title-asc" ? titleOrder : -titleOrder;
    }
    const updatedOrder = b.updatedAt.localeCompare(a.updatedAt);
    if (updatedOrder !== 0) return updatedOrder;
    const titleOrder = compareTitles(a.title, b.title);
    if (titleOrder !== 0) return titleOrder;
    return a.projectId.localeCompare(b.projectId);
  });

  return filtered;
}
