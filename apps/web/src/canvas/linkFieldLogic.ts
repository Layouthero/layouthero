// Pure helpers for the link field: what a person types, which kind a target is, where a place
// lives, and why a link must not be made. No DOM, no React, no core messages in the interface.
import { parseLinkTarget, type Document, type Node } from "@layouthero/core";

export type LinkKind = "address" | "page" | "node";

export function kindOfTarget(to: string): LinkKind | null {
  const parsed = parseLinkTarget(to);
  return parsed.ok ? parsed.kind : null;
}

/** What a person types: a bare address gets `https://`; anything with a scheme is kept as typed. */
export function normalizeLinkAddress(raw: string): string {
  const value = raw.trim();
  if (/^[a-z][a-z0-9+.-]*:/iu.test(value) || /\s/u.test(value)) return value;
  return value === "" ? value : `https://${value}`;
}

export type AddressRefusalKey = "empty" | "spaces" | "tooLong" | "start";

export function addressRefusalKey(error: string): AddressRefusalKey {
  if (error === "a link needs an address") return "empty";
  if (error.includes("at most")) return "tooLong";
  if (error.includes("spaces")) return "spaces";
  return "start";
}

export interface PlaceTarget {
  id: string;
  name: string;
  pageId: string;
  pageName: string;
  kind: Node["kind"];
}

/** Every frame and layer of every page, in document order. */
export function placeTargets(document: Document): PlaceTarget[] {
  return document.manifest.pages.flatMap((page) =>
    page.nodes.map((node) => ({ id: node.id.value, name: node.name, pageId: page.id.value, pageName: page.name, kind: node.kind })),
  );
}

export function filterPlaceTargets(targets: readonly PlaceTarget[], query: string): PlaceTarget[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...targets];
  return targets.filter((entry) => entry.name.toLowerCase().includes(needle));
}

/** Whether a `page:` or `node:` target names a page or a layer that is no longer in the project. */
export function isBrokenTarget(document: Document, to: string): boolean {
  const parsed = parseLinkTarget(to);
  if (!parsed.ok || parsed.kind === "address") return false;
  if (parsed.kind === "page") return !document.manifest.pages.some((page) => page.id.value === parsed.id);
  return !document.manifest.pages.some((page) => page.nodes.some((node) => node.id.value === parsed.id));
}

export type LinkTargetDescription =
  | { kind: "address"; url: string }
  | { kind: "page"; name: string; broken: boolean }
  | { kind: "node"; name: string; pageName: string; broken: boolean }
  | { kind: "unknown" };

/** The current link in words a person can read: a page or a place by name, never an id. */
export function describeLinkTarget(document: Document, to: string): LinkTargetDescription {
  const parsed = parseLinkTarget(to);
  if (!parsed.ok) return { kind: "unknown" };
  if (parsed.kind === "address") return { kind: "address", url: parsed.value };
  if (parsed.kind === "page") {
    const page = document.manifest.pages.find((entry) => entry.id.value === parsed.id);
    return { kind: "page", name: page?.name ?? "", broken: !page };
  }
  for (const page of document.manifest.pages) {
    const found = page.nodes.find((node) => node.id.value === parsed.id);
    if (found) return { kind: "node", name: found.name, pageName: page.name, broken: false };
  }
  return { kind: "node", name: "", pageName: "", broken: true };
}

/** The badge on a linked layer shows only when the layer is chosen or under the pointer, never on all. */
export function linkBadgeFor(nodeId: string, selection: readonly string[], hoveredId: string | null, hasLink: boolean): boolean {
  return hasLink && (selection.includes(nodeId) || hoveredId === nodeId);
}

export function findNodeName(document: Document, id: string): string | undefined {
  for (const page of document.manifest.pages) {
    const found = page.nodes.find((node) => node.id.value === id);
    if (found) return found.name;
  }
  for (const component of document.components) {
    const found = component.nodes.find((node) => node.id.value === id);
    if (found) return found.name;
  }
  return undefined;
}

export interface NestedRefusal {
  otherId: string;
  otherName: string;
  /** The other layer holds the link around this one, or this one holds it around the other. */
  role: "outer" | "inner";
  /** The other layer holds a link, or is written as a link or a button. */
  holder: "link" | "linkOrButton";
}

/**
 * Why a new link on `nodeId` would go around or inside another link or button, naming that layer.
 * `nestedLinks` lists pairs that already hold links; a link not yet made is judged by the same
 * relation over ancestors and descendants of the layer on every page and in every component.
 */
export function nestedRefusal(document: Document, nodeId: string): NestedRefusal | null {
  const holders = (node: Node) => node.link !== undefined || isLinkOrButton(node);
  const linkedText = (node: Node) => (node.text?.runs ?? []).some((run) => run.link !== undefined);
  /** The layer of the component of an instance that a link around the instance would go around. */
  const insideInstance = (node: Node): Node | undefined => {
    const component = node.component_ref ? document.components.find((item) => item.id.value === node.component_ref!.value) : undefined;
    return component?.nodes.find((item) => linkedText(item) || (item.id.value !== component.root_node_id.value && holders(item)));
  };
  for (const nodes of [...document.manifest.pages.map((page) => page.nodes), ...document.components.map((component) => component.nodes)]) {
    const byId = new Map(nodes.map((entry) => [entry.id.value, entry]));
    const node = byId.get(nodeId);
    if (!node) continue;
    let cursor = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    while (cursor) {
      if (holders(cursor)) return { otherId: cursor.id.value, otherName: cursor.name, role: "outer", holder: cursor.link !== undefined ? "link" : "linkOrButton" };
      cursor = cursor.parent_id ? byId.get(cursor.parent_id.value) : undefined;
    }
    const own = insideInstance(node);
    if (own) return { otherId: own.id.value, otherName: own.name, role: "inner", holder: "link" };
    const stack = [...node.children].reverse();
    const seen = new Set<string>([nodeId]);
    while (stack.length > 0) {
      const child = byId.get(stack.pop()!.value);
      if (!child || seen.has(child.id.value)) continue;
      seen.add(child.id.value);
      if (holders(child)) return { otherId: child.id.value, otherName: child.name, role: "inner", holder: child.link !== undefined ? "link" : "linkOrButton" };
      if (linkedText(child) || insideInstance(child)) return { otherId: child.id.value, otherName: child.name, role: "inner", holder: "link" };
      stack.push(...[...child.children].reverse());
    }
  }
  return null;
}

const isLinkOrButton = (node: Node): boolean =>
  node.element?.tag === "a" || node.element?.tag === "button" || node.semantic_role === "link" || node.semantic_role === "button";

/** The nearest layer around or inside `nodeId` that holds a link or is written as a link or a button. */
export function linkOrButtonRefusal(document: Document, pageId: string, nodeId: string): { name: string } | null {
  const page = document.manifest.pages.find((entry) => entry.id.value === pageId);
  if (!page) return null;
  const byId = new Map(page.nodes.map((entry) => [entry.id.value, entry]));
  const node = byId.get(nodeId);
  if (!node) return null;
  let cursor = node.parent_id ? byId.get(node.parent_id.value) : undefined;
  while (cursor) {
    if (cursor.link || isLinkOrButton(cursor)) return { name: cursor.name };
    cursor = cursor.parent_id ? byId.get(cursor.parent_id.value) : undefined;
  }
  const stack = [...node.children].reverse();
  const seen = new Set<string>([nodeId]);
  while (stack.length > 0) {
    const child = byId.get(stack.pop()!.value);
    if (!child || seen.has(child.id.value)) continue;
    seen.add(child.id.value);
    if (child.link || isLinkOrButton(child)) return { name: child.name };
    stack.push(...[...child.children].reverse());
  }
  return null;
}
