// Readable before/after of a proposal for a person at a terminal. It compares the document with the
// engine's own preview, so it shows what applying does, not what the agent says it does.
import type { Document } from "@layouthero/core";

/** Text an agent wrote can hold escape codes or direction marks that would redraw the terminal: show them as codes. */
export function safeText(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/gu, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);
}

const show = (value: unknown): string => (value === undefined ? "(none)" : safeText(JSON.stringify(value)));

interface Item {
  title: string;
  value: Record<string, unknown>;
  /** The page a layer is on. */
  page?: { id: string; name: string };
}

function itemsOf(document: Document): Map<string, Item> {
  const items = new Map<string, Item>();
  const add = (kind: string, key: string, name: string, value: object, where = "", page?: Item["page"]): void => {
    items.set(`${kind}:${key}`, { title: `${kind} "${name}" (${key})${where}`, value: value as Record<string, unknown>, ...(page !== undefined ? { page } : {}) });
  };
  const { manifest, tokens, components, ...rest } = document;
  const { pages, revision: _revision, updated_at: _updatedAt, site, ...settings } = manifest;
  const siteRecord = site ? (() => {
    const { files: _files, ...other } = site;
    return Object.keys(other).length > 0 ? { site: other } : {};
  })() : {};
  add("document", manifest.document_id.value, manifest.title, { ...rest, ...settings, ...siteRecord });
  for (const { nodes, ...page } of pages) {
    add("page", page.id.value, page.name, page);
    for (const node of nodes) add("layer", node.id.value, node.name, node, ` on page "${page.name}"`, { id: page.id.value, name: page.name });
  }
  for (const token of tokens) add("token", token.id.value, token.name, token);
  for (const { nodes, ...component } of components) {
    add("component", component.id.value, component.name, component);
    for (const node of nodes) add("layer", `${component.id.value}/${node.id.value}`, node.name, node, ` in component "${component.name}"`);
  }
  return items;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A color as a person reads it, or null for any other value. */
function hexOf(value: unknown): string | null {
  if (!isRecord(value) || (value.kind !== undefined && value.kind !== "solid")) return null;
  const { kind: _kind, r, g, b, a, ...rest } = value;
  const parts = [r, g, b, a];
  if (Object.keys(rest).length > 0 || !parts.every((part) => Number.isInteger(part) && (part as number) >= 0 && (part as number) <= 255)) return null;
  const hex = (part: unknown) => (part as number).toString(16).padStart(2, "0").toUpperCase();
  return `#${hex(r)}${hex(g)}${hex(b)}${a === 255 ? "" : hex(a)}`;
}

function fieldChanges(before: unknown, after: unknown, path: string, out: string[]): void {
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  const [from, to] = [hexOf(before), hexOf(after)];
  if (from && to) {
    out.push(`    ${safeText(path)}: ${from} -> ${to}`);
    return;
  }
  if (isRecord(before) && isRecord(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      fieldChanges(before[key], after[key], path ? `${path}.${key}` : key, out);
    }
    return;
  }
  out.push(`    ${safeText(path)}: ${show(before)} -> ${show(after)}`);
}

/** Every difference between two documents except the commit stamp, one line per changed value. */
export function describeChanges(before: Document, after: Document): string[] {
  const from = itemsOf(before);
  const to = itemsOf(after);
  const lines: string[] = [];
  for (const [key, item] of to) {
    const old = from.get(key);
    if (!old) {
      lines.push(`  + add ${safeText(item.title)}`, `    ${show(item.value)}`);
      continue;
    }
    // What moved to another page is said in words: its own fields may not have changed at all.
    if (old.page !== undefined && item.page !== undefined && old.page.id !== item.page.id) {
      lines.push(`  > move ${safeText(old.title.slice(0, old.title.lastIndexOf(" on page ")))} from page "${safeText(old.page.name)}" to page "${safeText(item.page.name)}"`);
    }
    const changes: string[] = [];
    fieldChanges(old.value, item.value, "", changes);
    if (changes.length > 0) lines.push(`  ~ change ${safeText(old.title)}`, ...changes);
  }
  for (const [key, item] of from) if (!to.has(key)) lines.push(`  - remove ${safeText(item.title)}`);
  const kept = new Set(after.manifest.pages.flatMap((page) => page.prototype?.links.map((link) => link.id.value) ?? []));
  for (const page of before.manifest.pages) {
    const name = (id: string) => safeText(page.nodes.find((node) => node.id.value === id)?.name ?? id);
    for (const link of page.prototype?.links ?? []) {
      if (!kept.has(link.id.value)) lines.push(`  - remove link from "${name(link.source_node_id.value)}" to "${name(link.target_frame_id.value)}" (${safeText(link.id.value)})`);
    }
  }
  const beforeFiles = new Map((before.manifest.site?.files ?? []).map((file) => [file.path.toLowerCase(), file]));
  const afterFiles = new Map((after.manifest.site?.files ?? []).map((file) => [file.path.toLowerCase(), file]));
  for (const [key, file] of afterFiles) {
    const oldFile = beforeFiles.get(key);
    if (!oldFile) {
      lines.push(`  + add site file "${safeText(file.path)}"`, `    after: ${show(file.text)}`);
    } else if (oldFile.path !== file.path || oldFile.text !== file.text) {
      lines.push(`  ~ change site file "${safeText(file.path)}"`, `    before: ${show(oldFile.text)}`, `    after: ${show(file.text)}`);
    }
  }
  for (const [key, oldFile] of beforeFiles) {
    if (!afterFiles.has(key)) {
      lines.push(`  - remove site file "${safeText(oldFile.path)}"`, `    before: ${show(oldFile.text)}`);
    }
  }
  return lines;
}
