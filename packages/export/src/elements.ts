// Which element every layer is written as (`export.elements.1`). The record of a layer and its role ask
// for a tag; HTML does not allow every one everywhere, so the answer depends on what is around the layer.
// The exporters, the outline of a page and the inspector all read it here.
import {
  askedTag,
  componentRoot,
  documentInUse,
  fittedElement,
  tagsFor,
  type Document,
  type ElementRole,
  type ElementSettings,
  type ElementTag,
  type Id,
  type Node,
} from "@layouthero/core";
import { expandInstances } from "./expandInstances";
import type { ExportDiagnostic } from "./types";

/**
 * The record of a layer as the exporters read it: the tag it is written with, and besides the roles of a
 * record, the two a list needs: on the list itself, and on the boxes of one that is written as boxes.
 */
type Written = { tag?: ElementTag; role?: ElementRole | "list" | "listitem"; submit?: true };

interface Around {
  /** The parent is a list, or a box that stands for one. */
  list: "list" | "boxes" | null;
  /** The nearest button or link around the layer: whether it is one by its record. */
  control: { byRecord: boolean } | null;
  form: boolean;
}

const isControl = (tag: string | undefined): boolean => tag === "button" || tag === "a";

/** The layer without a tag it cannot take, which only an instance can end up with. */
function fitted(node: Node, report: (ruleId: string, message: string, severity?: ExportDiagnostic["severity"]) => void): Node {
  const tag = node.element?.tag;
  if (tag === undefined || tagsFor(node.kind).includes(tag)) return node;
  report("ELEMENT_TAG_IGNORED", `Layer ${node.id.value}: the tag ${tag} does not fit this kind of layer, so the export chooses the element.`);
  return { ...node, element: fittedElement(node.kind, node.element) };
}

/** The expanded document with the record of every layer saying what it is written as. */
export function planElements(document: Document, templateLayers?: ReadonlyMap<string, Id>): { document: Document; diagnostics: ExportDiagnostic[] } {
  const diagnostics: ExportDiagnostic[] = [];
  const pages = document.manifest.pages.map((page) => {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const changed = new Map<string, Node>();
    const reporter =
      (node: Node) =>
      (ruleId: string, message: string, severity: ExportDiagnostic["severity"] = "warning") =>
        // A layer of a component is not on the page; the finding points at its instance.
        diagnostics.push({ ruleId, severity, nodeId: templateLayers?.get(node.id.value) ?? node.id, message });

    const visit = (id: string, around: Around): void => {
      const source = byId.get(id);
      if (!source || changed.has(id)) return;
      const report = reporter(source);
      const node = fitted(source, report);
      const asked = askedTag(node);
      const byRecord = node.element?.tag !== undefined;
      let written = asked;
      let extra: Written["role"];

      if (around.list === "list" && asked === undefined) written = "li";
      else if (around.list === "boxes" && (asked === undefined || asked === "li")) {
        written = "div";
        extra = "listitem";
      } else if (around.list === null && asked === "li") {
        written = "div";
        report("ELEMENT_ITEM_OUTSIDE_LIST", `Layer ${node.id.value}: a list item stands only in a list, so it is written as a box.`);
      }
      // Two roles alone are left as they were written before a layer could have a tag.
      if (isControl(written) && around.control && (byRecord || around.control.byRecord)) {
        written = "div";
        report("ELEMENT_NESTED_CONTROL", `Layer ${node.id.value}: a button or a link cannot stand inside another, so it is written as a box.`);
      }
      if (written === "form" && around.form) {
        written = "div";
        report("ELEMENT_NESTED_FORM", `Layer ${node.id.value}: a form cannot stand inside another, so it is written as a box.`);
      }
      let list: Around["list"] = null;
      if (written === "ul" || written === "ol") {
        const items = node.children.every((child) => {
          const layer = byId.get(child.value);
          const tag = layer && askedTag(fitted(layer, () => undefined));
          return tag === undefined || tag === "li";
        });
        list = items ? "list" : "boxes";
        // Without its markers Safari's screen reader takes a list for a box, unless the element says what it is.
        extra = "list";
        if (!items) {
          written = "div";
          report("ELEMENT_LIST_NOT_KEPT", `Layer ${node.id.value}: not every layer in it can be a list item, so the list is written as boxes with the roles of a list.`);
        }
      }
      if (written === "form") report("FORM_SENDS_NOTHING", `Layer ${node.id.value}: the form has no address, so nothing is sent.`, "info");

      const role = node.element?.role ?? extra;
      const submit = node.element?.submit === true && written === "button";
      if (node !== source || written !== asked || extra !== undefined || (byRecord && node.element?.submit === true && !submit) || (written !== undefined && !byRecord && written === "li")) {
        const element: Written = { ...(written !== undefined ? { tag: written } : {}), ...(role !== undefined ? { role } : {}), ...(submit ? { submit: true } : {}) };
        changed.set(id, { ...node, element: element as ElementSettings });
      }
      const inside: Around = {
        list,
        control: isControl(written) ? { byRecord } : around.control,
        form: around.form || written === "form",
      };
      for (const child of node.children) visit(child.value, inside);
    };

    for (const root of page.ordered_root_ids) visit(root.value, { list: null, control: null, form: false });
    return changed.size === 0 ? page : { ...page, nodes: page.nodes.map((node) => changed.get(node.id.value) ?? node) };
  });
  return { document: { ...document, manifest: { ...document.manifest, pages } }, diagnostics };
}

/** The element a planned layer is written as. */
export const tagOf = (node: Node): string => askedTag(node) ?? (node.kind === "text" ? "p" : "div");

const LANDMARKS: ReadonlySet<string> = new Set(["header", "nav", "main", "aside", "footer", "section", "form"]);

export interface OutlineEntry {
  /** The layer of the page to select: for what a component holds, its instance. */
  layerId: string;
  /** The tag, or `search` for a layer with that role. */
  tag: string;
  /** 1 to 6 for a heading. */
  level?: number;
  /** How many entries are around this one. */
  depth: number;
  /** The words of a heading, else the name of the layer. */
  title: string;
  /** False for what a component holds: its tags are changed in the component. */
  editable: boolean;
  /** A heading whose layer takes no heading tag, such as a box that is one by its role: its level stays. */
  levelFixed?: true;
}

/** Headings and landmarks of a page in the order the export writes them. */
export function pageOutline(source: Document, pageId: string): OutlineEntry[] {
  const used = documentInUse(source);
  const page = used.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return [];
  const expanded = expandInstances({ ...used, manifest: { ...used.manifest, pages: [page] } });
  const planned = planElements(expanded.document, expanded.templateLayers).document.manifest.pages[0]!;
  const byId = new Map(planned.nodes.map((node) => [node.id.value, node]));
  const out: OutlineEntry[] = [];
  const words = (node: Node): string => {
    if (node.text && "characters" in node.text) return String(node.text.characters);
    for (const child of node.children) {
      const layer = byId.get(child.value);
      const found = layer?.visible ? words(layer) : "";
      if (found) return found;
    }
    return "";
  };
  const visit = (id: string, depth: number): void => {
    const node = byId.get(id);
    if (!node?.visible) return;
    const tag = tagOf(node);
    const level = /^h([1-6])$/.exec(tag)?.[1];
    const shown = level || LANDMARKS.has(tag) ? tag : node.element?.role === "search" ? "search" : null;
    if (shown) {
      const layerId = expanded.templateLayers.get(id)?.value ?? id;
      const title = (level ? words(node) : "").replace(/\s+/g, " ").trim();
      const fixed = level !== undefined && !(tagsFor(node.kind) as readonly string[]).includes(tag);
      out.push({ layerId, tag: shown, ...(level ? { level: Number(level) } : {}), ...(fixed ? { levelFixed: true as const } : {}), depth, title: title || node.name, editable: layerId === id });
    }
    for (const child of node.children) visit(child.value, shown ? depth + 1 : depth);
  };
  for (const root of planned.ordered_root_ids) visit(root.value, 0);
  return out;
}

export interface ElementChoice {
  /** The tags the layer can be given; none for shapes and pictures. */
  tags: readonly ElementTag[];
  /** What it is written as without a tag of its own. */
  automatic: string;
  /** What it is written as now. */
  written: string;
  /** Its own record. */
  record: ElementSettings | undefined;
  /** For an instance: what its component says, which holds where the instance says nothing. */
  inherited: ElementSettings | undefined;
}

/** What the inspector offers for a layer of a page or of a component. */
export function elementChoice(source: Document, nodeId: string): ElementChoice | null {
  const used = documentInUse(source);
  const own = [...used.manifest.pages, ...used.components].find((owner) => owner.nodes.some((node) => node.id.value === nodeId));
  const node = own?.nodes.find((item) => item.id.value === nodeId);
  if (!own || !node) return null;
  // The layers of a component are looked at as a page of their own.
  const page = used.manifest.pages.find((item) => item === own) ?? {
    id: own.id,
    name: own.name,
    nodes: own.nodes,
    ordered_root_ids: own.nodes.filter((item) => item.parent_id === null).map((item) => item.id),
  };
  const writtenIn = (layers: Node[]): string => {
    const expanded = expandInstances({ ...used, manifest: { ...used.manifest, pages: [{ ...page, nodes: layers }] } });
    const planned = planElements(expanded.document).document.manifest.pages[0]!.nodes.find((item) => item.id.value === nodeId);
    return planned ? tagOf(planned) : "div";
  };
  const { tag: _, submit: __, ...rest } = node.element ?? {};
  const without = page.nodes.map((item) => (item.id.value === nodeId ? { ...item, element: rest } : item));
  const root = node.kind === "instance" && node.component_ref ? componentRoot(used.components, node.component_ref.value) : undefined;
  return { tags: tagsFor(root?.kind ?? node.kind), automatic: writtenIn(without), written: writtenIn([...page.nodes]), record: node.element ?? undefined, inherited: root?.element };
}
