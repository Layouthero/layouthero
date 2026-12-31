// Tags and roles of a layer in exported code (`export.elements.1`).
//
// Storage is the optional `Node.element` = `{ tag?, role?, submit? }`. `format_version` stays 1 and a
// document that uses it declares the feature (see addedFeatures.ts). The tag wins over `semantic_role`,
// which stays as it is: that field also marks layers the assistant must not read. Mirrors `elements.rs`.
import type { Operation } from "./commands";
import type { Document, Node, NodeKind } from "./index";

export const EXPORT_ELEMENTS_FEATURE = "export.elements.1";

export const TEXT_TAGS = ["p", "h1", "h2", "h3", "h4", "h5", "h6", "span", "blockquote", "li", "button", "a"] as const;
export const CONTAINER_TAGS = [
  "div", "section", "article", "nav", "main", "header", "footer", "aside", "figure", "ul", "ol", "li", "form", "button", "a",
] as const;
/** Only what no tag says. */
export const ELEMENT_ROLES = ["img", "group", "search", "dialog", "alert", "status", "tablist", "tab", "tabpanel"] as const;

export type ElementTag = (typeof TEXT_TAGS)[number] | (typeof CONTAINER_TAGS)[number];
export type ElementRole = (typeof ELEMENT_ROLES)[number];

/** What a layer is in exported code. Each key is left out when it says nothing. */
export interface ElementSettings {
  tag?: ElementTag;
  role?: ElementRole;
  /** A button that sends the form it is in. */
  submit?: true;
}

const ALL_TAGS: readonly ElementTag[] = [...new Set<ElementTag>([...TEXT_TAGS, ...CONTAINER_TAGS])];

/**
 * The tags a layer of this kind takes. Shapes and pictures take none. An instance is what its component is,
 * so the record on it may hold any tag; commands check it against the component (`instanceTagError`).
 */
export function tagsFor(kind: NodeKind | string): readonly ElementTag[] {
  if (kind === "text") return TEXT_TAGS;
  if (kind === "frame" || kind === "group") return CONTAINER_TAGS;
  return kind === "instance" ? ALL_TAGS : [];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => (list as readonly unknown[]).includes(value);

/** Why a layer of this kind cannot hold this record; null when it can. `null` and no record are fine. */
export function elementError(kind: unknown, value: unknown, context: string): string | null {
  if (value === undefined || value === null) return null;
  const at = `${context}.element`;
  if (!isRecord(value)) return `${at} must be an object`;
  const extra = Object.keys(value).find((key) => key !== "tag" && key !== "role" && key !== "submit");
  if (extra !== undefined) return `${at}.${extra} is not a key of an element`;
  const { tag, role, submit } = value;
  if (tag !== undefined && !isOneOf(tagsFor(String(kind)), tag)) return `${at}.tag ${JSON.stringify(tag)} is not a tag of a ${String(kind)} layer`;
  if (role !== undefined && !isOneOf(ELEMENT_ROLES, role)) return `${at}.role ${JSON.stringify(role)} is not a role LayoutHero writes`;
  if (submit !== undefined && typeof submit !== "boolean") return `${at}.submit must be true or false`;
  // An instance may take the tag from its component.
  if (submit === true && tag !== "button" && !(kind === "instance" && tag === undefined)) return `${at}.submit is only for a button`;
  return null;
}

/** The record as it is stored: in one order, without defaults; undefined when nothing is left. */
export function normalizedElement(value: ElementSettings | null | undefined): ElementSettings | undefined {
  if (!value) return undefined;
  const out: ElementSettings = {};
  if (value.tag !== undefined) out.tag = value.tag;
  if (value.role !== undefined) out.role = value.role;
  if (value.submit === true) out.submit = true;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** An instance's own values over those of its component, key by key. Sending goes with a tag that is no button. */
export function mergedElement(own: ElementSettings | null | undefined, component: ElementSettings | null | undefined): ElementSettings | undefined {
  const out: ElementSettings = { ...component, ...own };
  if (out.tag !== undefined && out.tag !== "button") delete out.submit;
  return normalizedElement(out);
}

/** The record without what a layer of this kind cannot hold, which only an instance can bring to it. */
export function fittedElement(kind: NodeKind, element: ElementSettings | null | undefined): ElementSettings | undefined {
  if (!element) return undefined;
  const out: ElementSettings = { ...element };
  if (out.tag !== undefined && !tagsFor(kind).includes(out.tag)) delete out.tag;
  if (out.tag !== "button") delete out.submit;
  return normalizedElement(out);
}

export function nodeUsesElement(node: Record<string, unknown>): boolean {
  return isRecord(node.element) && normalizedElement(node.element as ElementSettings) !== undefined;
}

type Tagged = { readonly element?: ElementSettings | null; readonly semantic_role?: string | null };

const ROLE_TAGS: Readonly<Record<string, ElementTag>> = {
  button: "button",
  link: "a",
  heading: "h2",
  main: "main",
  header: "header",
  footer: "footer",
};

/** The tag the layer asks for, by its record or else its role; undefined: the export chooses. */
export function askedTag(node: Tagged): ElementTag | undefined {
  return node.element?.tag ?? (node.semantic_role ? ROLE_TAGS[node.semantic_role] : undefined);
}

/**
 * The role checks judge a layer by: a tag of a control or of something else wins over `semantic_role`.
 */
export function controlRole(node: Tagged): string | null {
  const tag = node.element?.tag;
  if (tag === "button") return "button";
  if (tag === "a") return "link";
  if (tag !== undefined && (node.semantic_role === "button" || node.semantic_role === "link")) return null;
  return node.semantic_role ?? null;
}

interface ComponentLike {
  readonly id: { value: string };
  readonly root_node_id: { value: string };
  readonly nodes: readonly Node[];
}

/**
 * The root layer an instance of this component is drawn as, through components whose root is an instance;
 * the record is that of the outermost root that has one, as expansion merges them. Undefined when the
 * component cannot be followed.
 */
export function componentRoot(components: readonly ComponentLike[], componentId: string): { kind: NodeKind; element: ElementSettings | undefined } | undefined {
  let id: string | undefined = componentId;
  let element: ElementSettings | undefined;
  for (let depth = 0; id && depth < 16; depth += 1) {
    const component = components.find((item) => item.id.value === id);
    const root = component?.nodes.find((node) => node.id.value === component.root_node_id.value);
    if (!root) return undefined;
    element = mergedElement(element, root.element);
    if (root.kind !== "instance") return { kind: root.kind, element };
    id = root.component_ref?.value;
  }
  return undefined;
}

/**
 * The document with every instance on a page holding the record it is shown with, its own over its component's,
 * for those who judge the layers as they stand. `components` are the ones instances show (`componentsInUse`).
 */
export function withShownElements(document: Document, components: readonly ComponentLike[]): Document {
  let changed = false;
  const pages = document.manifest.pages.map((page) => ({
    ...page,
    nodes: page.nodes.map((node) => {
      if (node.kind !== "instance" || !node.component_ref) return node;
      const root = componentRoot(components, node.component_ref.value);
      if (!root?.element) return node;
      changed = true;
      return { ...node, element: fittedElement(root.kind, mergedElement(node.element, root.element)) };
    }),
  }));
  return changed ? { ...document, manifest: { ...document.manifest, pages } } : document;
}

/** Why a command must not give this instance its record: the tag does not fit what the component is. */
export function instanceElementError(
  components: readonly ComponentLike[],
  node: { id: { value: string }; kind: NodeKind; component_ref: { value: string } | null; element?: ElementSettings | null },
): string | null {
  if (node.kind !== "instance" || !node.element || !node.component_ref) return null;
  const root = componentRoot(components, node.component_ref.value);
  if (!root) return null;
  const context = `node ${node.id.value}`;
  const { submit, ...own } = node.element;
  const ownError = elementError(root.kind, own, context);
  if (ownError) return ownError;
  return submit && (own.tag ?? root.element?.tag) !== "button" ? `${context}.element.submit is only for a button` : null;
}

/**
 * Why a command must not run: a record it writes does not fit its layer. The record is checked as it was
 * sent, before it is put in order, so a key nobody knows is refused and not dropped.
 */
export function elementOperationIssue(
  document: Document,
  operation: Operation,
  components: () => readonly ComponentLike[],
): string | null {
  const layers = () => [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)];
  // Only where there is a record: a command with layers that are not whole has its own refusal.
  const written = (node: Node | null | undefined): string | null => {
    const element: unknown = node?.element;
    if (!node || element === undefined || element === null) return null;
    return elementError(node.kind, element, `node ${node.id?.value}`) ?? instanceElementError(components(), node);
  };
  const patched = (id: { value: string }, patch: { element?: ElementSettings | null }, known: () => readonly Node[]): string | null => {
    if (patch.element === undefined) return null;
    const node = known().find((item) => item.id.value === id.value);
    return node ? written({ ...node, element: patch.element }) : null;
  };
  const all = (nodes: readonly Node[] | undefined): string | null => {
    for (const node of nodes ?? []) {
      const issue = written(node);
      if (issue) return issue;
    }
    return null;
  };
  switch (operation.kind) {
    case "CreateNode":
      return written(operation.node);
    case "UpdateNode":
      return patched(operation.id, operation.patch, layers);
    case "CreateComponent":
      return all(operation.component.nodes);
    case "UpdateComponent": {
      const own = () => document.components.find((component) => component.id.value === operation.id.value)?.nodes ?? [];
      for (const item of operation.patch.node_patches ?? []) {
        const issue = patched(item.id, item.patch, own);
        if (issue) return issue;
      }
      return all(operation.patch.nodes);
    }
    default:
      return null;
  }
}
