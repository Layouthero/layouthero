// V5-F10 (0.3.7, C208): select all instances of a component. The current page is selected at once;
// other pages are listed with their counts and opened on request. Instances inside other components
// cannot be selected and are counted. Hidden and locked layers follow selectionBlock (0.4.9).
import type { Document, Page } from "@layouthero/core";
import { selectionBlock } from "./selection.ts";
import { shownPage } from "./drawnRange.ts";

export interface InstancePage {
  pageId: string;
  pageName: string;
  /** The instances on the page that selectionBlock allows. */
  ids: string[];
}

export interface AllInstances {
  /** Selectable instances on the current page. */
  here: string[];
  /** Instances on the current page that hidden or locked layers keep out. */
  blocked: number;
  /** Other pages holding selectable instances, in the document's order. */
  other: InstancePage[];
  /** Instances inside other components' definitions: counted, never selected. */
  inside: number;
}

function onPage(document: Document, page: Page, componentId: string): { ids: string[]; blocked: number } {
  const ids: string[] = [];
  let blocked = 0;
  const shown = shownPage(document, page);
  for (const node of page.nodes) {
    if (node.kind !== "instance" || node.component_ref?.value !== componentId) continue;
    if (selectionBlock(shown, node.id.value).ok) ids.push(node.id.value);
    else blocked++;
  }
  return { ids, blocked };
}

export function selectAllInstances(document: Document, componentId: string, currentPageId: string): AllInstances {
  let here: string[] = [];
  let blocked = 0;
  const other: InstancePage[] = [];
  for (const page of document.manifest.pages) {
    const found = onPage(document, page, componentId);
    if (page.id.value === currentPageId) {
      here = found.ids;
      blocked = found.blocked;
    } else if (found.ids.length > 0) {
      other.push({ pageId: page.id.value, pageName: page.name, ids: found.ids });
    }
  }
  const inside = document.components.flatMap((component) =>
    component.nodes.filter((node) => node.kind === "instance" && node.component_ref?.value === componentId),
  ).length;
  return { here, blocked, other, inside };
}
