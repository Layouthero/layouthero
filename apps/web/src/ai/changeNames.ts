import type { Document, Operation } from "@layouthero/core";
import type { useI18n, MessageKey } from "../i18n/index.ts";

type Translate = ReturnType<typeof useI18n>["t"];
type Subject = "unnamed" | "layer" | "frame" | "page" | "instance" | "token" | "collection" | "style" | "font" | "variants" | "component";

export function nameLookup(documents: readonly Document[]): Map<string, string> {
  const names = new Map<string, string>();
  const add = (id: string, name: string | undefined) => {
    if (name?.trim() && !names.has(id)) names.set(id, name.trim());
  };
  for (const document of documents) {
    add(document.manifest.document_id.value, document.manifest.title);
    for (const { id, name } of [
      ...document.manifest.pages, ...document.components, ...document.tokens,
      ...(document.token_collections ?? []), ...(document.styles ?? []),
      ...(document.component_sets ?? []), ...(document.manifest.breakpoints ?? []),
    ]) add(id.value, name);
    for (const font of document.fonts ?? []) add(font.sha256, font.family || font.name);
    for (const owner of [...document.manifest.pages, ...document.components]) {
      for (const node of owner.nodes) add(node.id.value, node.name);
    }
    for (const page of document.manifest.pages) {
      for (const entry of [...(page.sections ?? []), ...(page.export_areas ?? [])]) add(entry.id.value, entry.name);
    }
  }
  return names;
}

export function subjectName(t: Translate, names: ReadonlyMap<string, string>, id: string, kind: Subject = "unnamed"): string {
  return names.get(id)?.trim() || t(`ai.subject.${kind}` satisfies MessageKey);
}

export function operationSubject(kind: Operation["kind"]): Subject {
  if (kind.endsWith("TokenCollection")) return "collection";
  if (kind.endsWith("ComponentSet")) return "variants";
  if (kind.endsWith("Component")) return "component";
  if (kind.endsWith("Instance") || kind.includes("Override") && !kind.includes("WidthOverride") || kind === "SetInstanceVariant") return "instance";
  if (kind.endsWith("Token") && !kind.startsWith("Bind")) return "token";
  if (kind.endsWith("Page") && kind !== "MoveNodeToPage" || kind === "SetPageCanvas" || kind === "SetPageModes") return "page";
  if (kind.includes("ProjectFont")) return "font";
  if (kind.endsWith("Style") && kind !== "SetStyle" && kind !== "SetIconStyle") return "style";
  if (/Node|Layout|Grid|Placement|WidthOverride|Text|Icon|Bind|SetStyle/.test(kind)) return "layer";
  return "unnamed";
}

export function operationTargetName(t: Translate, op: Operation, names: ReadonlyMap<string, string>, base?: Document | null): string {
  const name = (id: string, kind = operationSubject(op.kind)) => subjectName(t, names, id, kind);
  if ("font" in op) return op.font.family || op.font.name || t("ai.subject.font");
  if ("sha256" in op) return name(op.sha256);
  if (op.kind === "AddGuide" || op.kind === "UpdateGuide" || op.kind === "RemoveGuide") {
    return op.node_id ? name(op.node_id.value, "frame") : name(op.page_id.value, "page");
  }
  if (op.kind === "CreatePrototypeLink") return name(op.source_node_id.value, "layer");
  if (op.kind === "DeletePrototypeLink" || op.kind === "SetPrototypeStartFrame") return name(op.page_id.value, "page");
  const made = "node" in op ? op.node : "token" in op ? op.token : "collection" in op ? op.collection
    : "component" in op ? op.component : "breakpoint" in op ? op.breakpoint : op.kind === "CreateStyle" ? op.style
      : op.kind === "CreateComponentSet" ? op.set : undefined;
  if (made) return made.name.trim() || name(made.id.value);
  const target = "id" in op ? op.id : "instance_id" in op ? op.instance_id : "node_id" in op ? op.node_id
    : "page_id" in op ? op.page_id : undefined;
  if (target) {
    const named = names.get(target.value)?.trim() || ("name" in op ? op.name?.trim() : undefined);
    return named || name(target.value);
  }
  return base ? names.get(base.manifest.document_id.value) || base.manifest.title.trim() || t("ai.stale.project") : "";
}
