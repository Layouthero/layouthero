// What the rename window renames. The rules and the plan are the core's (`renameLayers.ts`), the same the command
// line and MCP use.
import type { Document, RenameInput } from "@layouthero/core";

export type RenameScope = "selection" | "page" | "file";

export function renamePages(document: Document, pageId: string, scope: RenameScope, selection: readonly string[]): RenameInput["pages"] {
  if (scope === "file") return document.manifest.pages.map((page) => ({ pageId: page.id.value, ids: null }));
  return [{ pageId, ids: scope === "selection" ? selection : null }];
}

/** The names a regular expression has to be run on, each once. */
export function renameSources(document: Document, pages: RenameInput["pages"]): string[] {
  const names = new Set<string>();
  for (const { pageId, ids } of pages) {
    const wanted = ids ? new Set(ids) : null;
    for (const node of document.manifest.pages.find((page) => page.id.value === pageId)?.nodes ?? []) {
      if (!wanted || wanted.has(node.id.value)) names.add(node.name);
    }
  }
  return [...names];
}
