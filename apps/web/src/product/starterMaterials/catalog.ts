// GO09 — starter materials for a specific alpha release candidate (AGPL-3.0-only originals).

import { formatShortcut } from "../../editor/commands.ts";
import { START_SHORTCUTS } from "../../editor/helpShortcuts.ts";
import { WORKSPACE_ACTION_INVENTORY } from "../workspaceFeatureMap";
import { localizedFields, translateNow } from "../../i18n/index.ts";
import type { MessageKey } from "../../i18n/pl.ts";

/** Document bundle version; bump when routes or rollout labels change materially. */
export const STARTER_MATERIALS_VERSION = "2026-12-19-alpha.1" as const;

export type StarterMaterialKind = "guide" | "shortcuts" | "migrations" | "file-rescue";

export interface StarterMaterialLink {
  label: string;
  /** In-app hash route or path relative to published shell. */
  href: string;
}

export interface StarterMaterialDoc {
  id: string;
  kind: StarterMaterialKind;
  title: string;
  version: string;
  bodyMarkdown: string;
  links: readonly StarterMaterialLink[];
  /** Features a reader may look for that do not work yet: ids of the feature map, shown by their names. */
  deferredFeatures: readonly string[];
}

/** Names of the listed features that the feature map still marks as planned, in the active locale. */
export function deferredLabels(doc: StarterMaterialDoc): string[] {
  return WORKSPACE_ACTION_INVENTORY.filter((a) => a.rollout === "planned" && doc.deferredFeatures.includes(a.id)).map((a) => a.label);
}

/** The rows of the shortcut table, with the keys of this computer. */
function shortcutRows(): string {
  return START_SHORTCUTS.map((item) => `| ${translateNow(item.label)} | \`${formatShortcut(item.shortcut) ?? item.shortcut}\` |`).join("\n");
}

function link(labelKey: MessageKey, href: string) {
  return localizedFields({ href }, { label: labelKey });
}

interface DocDef {
  id: string;
  kind: StarterMaterialKind;
  titleKey: MessageKey;
  bodyKey: MessageKey;
  /** Evaluated at display time, so values follow the active locale. */
  bodyParams: () => Record<string, string | number>;
  links: readonly StarterMaterialLink[];
  deferredFeatures: StarterMaterialDoc["deferredFeatures"];
}

/** Title and body are read at display time in the active locale; ids, version and hrefs are data. */
function doc(def: DocDef): StarterMaterialDoc {
  const out = localizedFields(
    { id: def.id, kind: def.kind, version: STARTER_MATERIALS_VERSION, links: def.links, deferredFeatures: def.deferredFeatures },
    { title: def.titleKey },
  );
  Object.defineProperty(out, "bodyMarkdown", {
    enumerable: true,
    get: () => translateNow(def.bodyKey, def.bodyParams()),
  });
  return out as unknown as StarterMaterialDoc;
}

export const STARTER_MATERIAL_DOCS: readonly StarterMaterialDoc[] = [
  doc({
    id: "przewodnik",
    kind: "guide",
    titleKey: "materials.doc.guide.title",
    bodyKey: "materials.doc.guide.body",
    bodyParams: () => ({ projectTitle: translateNow("materials.doc.guide.title") }),
    links: [link("materials.link.projectList", "/projects")],
    deferredFeatures: ["deliver-publish-hosted"],
  }),
  doc({
    id: "skroty",
    kind: "shortcuts",
    titleKey: "materials.doc.shortcuts.title",
    bodyKey: "materials.doc.shortcuts.body",
    bodyParams: () => ({ shortcuts: shortcutRows() }),
    links: [link("materials.link.keyboardPrefs", "/settings/preferences")],
    deferredFeatures: [],
  }),
  doc({
    id: "migracje",
    kind: "migrations",
    titleKey: "materials.doc.migrations.title",
    bodyKey: "materials.doc.migrations.body",
    bodyParams: () => ({}),
    links: [],
    deferredFeatures: [],
  }),
  doc({
    id: "ratowanie-pliku",
    kind: "file-rescue",
    titleKey: "materials.doc.rescue.title",
    bodyKey: "materials.doc.rescue.body",
    bodyParams: () => ({}),
    links: [link("materials.link.projectList", "/projects")],
    deferredFeatures: [],
  }),
] as const;

export type StarterLinkIssue = { docId: string; href: string; message: string };

const ALLOWED_ROUTE_PREFIXES = [
  "/projects",
  "/projects/new",
  "/p/",
  "/settings/",
  "/starter-materials",
] as const;

/** Validates in-app links and strips dead external URLs (none allowed). */
export function validateStarterMaterialLinks(): StarterLinkIssue[] {
  const issues: StarterLinkIssue[] = [];
  for (const doc of STARTER_MATERIAL_DOCS) {
    for (const link of doc.links) {
      if (!link.href.startsWith("/")) {
        issues.push({ docId: doc.id, href: link.href, message: "Dozwolone są wyłącznie ścieżki względne aplikacji." });
        continue;
      }
      if (link.href.includes("://")) {
        issues.push({ docId: doc.id, href: link.href, message: "Zewnętrzne URL są niedozwolone w materiałach startowych." });
        continue;
      }
      const allowed = ALLOWED_ROUTE_PREFIXES.some(
        (prefix) => link.href === prefix || link.href.startsWith(prefix),
      );
      if (!allowed) {
        issues.push({ docId: doc.id, href: link.href, message: "Odnośnik poza opublikowanym routingiem kandydata." });
      }
    }
  }
  return issues;
}

export function findStarterMaterial(id: string): StarterMaterialDoc | undefined {
  return STARTER_MATERIAL_DOCS.find((doc) => doc.id === id);
}