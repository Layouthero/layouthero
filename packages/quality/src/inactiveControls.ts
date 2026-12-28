// V5-F06 (0.3.8): the layers that draw a control nobody can use. WCAG 1.4.3 and 1.4.11 ask no contrast of them.
import { componentsBySource, type Document } from "@layouthero/core";

/** The ids of the page layers a variant with the disabled look is made from, the frame of the variant and all in it. */
export function inactiveLayers(document: Document): ReadonlySet<string> {
  const disabled = new Set<string>();
  for (const set of document.component_sets ?? []) {
    for (const [at, axis] of set.axes.entries()) {
      const look = axis.states?.disabled;
      if (look === undefined) continue;
      for (const member of set.members) if (member.values[at] === look) disabled.add(member.component_id.value);
    }
  }
  const inactive = new Set<string>();
  if (disabled.size === 0) return inactive;
  const sources = componentsBySource(document);
  for (const page of document.manifest.pages) {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const open = page.nodes.filter((node) => sources.get(node.id.value)?.some((component) => disabled.has(component.id.value)));
    for (let node = open.pop(); node; node = open.pop()) {
      if (inactive.has(node.id.value)) continue;
      inactive.add(node.id.value);
      for (const child of node.children) if (byId.has(child.value)) open.push(byId.get(child.value)!);
    }
  }
  return inactive;
}
