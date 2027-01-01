// The prototype's click links that the website does not carry: a layer goes somewhere there only by its site link.
import { documentInUse, withoutPrivateLayers, type Document } from "@layouthero/core";
import { buildSiteLinks, expandInstances } from "@layouthero/export";

/** How many click links of the prototype lead nowhere on the website. Private layers are in no export. */
export function prototypeLinksOffSite(document: Document): number {
  const shown = documentInUse(withoutPrivateLayers(document).document);
  const site = buildSiteLinks(shown);
  // An instance carries the link of its component's root, as the export writes it.
  const written = new Map(expandInstances(shown).document.manifest.pages.map((page) => [page.id.value, new Map(page.nodes.map((node) => [node.id.value, node]))]));
  let count = 0;
  for (const page of shown.manifest.pages) {
    for (const link of page.prototype?.links ?? []) {
      if (link.trigger !== "click") continue;
      const node = written.get(page.id.value)?.get(link.source_node_id.value);
      if (!node) continue;
      // Only a link the export keeps: one to a page or a layer that is gone, hidden or private is written without it.
      if (node.link?.to !== undefined && site.resolve(node.link.to, page.id.value).ok) continue;
      count += 1;
    }
  }
  return count;
}
