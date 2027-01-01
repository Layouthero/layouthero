import {
  createId,
  MAX_COORDINATE,
  PINNED_FONT_ID,
  parseId,
  validateTextBody,
  type Document,
  type FrameLayoutGrid,
  type Node,
  type Page,
  type Paint,
  type TextBody,
} from "@layouthero/core";
import type { CanvasBatch, Rect } from "./types.ts";
import { translateNow } from "../i18n/index.ts";

export const DEFAULT_TEXT_FONT_SIZE = 16;

export type FrameCommand =
  | { ok: true; nodeId: string; batch: CanvasBatch }
  | { ok: false; message: string };

export type NodeCommand =
  | { ok: true; nodeId: string; batch: CanvasBatch }
  | { ok: false; message: string };

export function nextFrameName(page: Page): string {
  return nextNodeName(page, "frame");
}

export function nextRectName(page: Page): string {
  return nextNodeName(page, "rect");
}

export function nextEllipseName(page: Page): string {
  return nextNodeName(page, "ellipse");
}

export function nextTextName(page: Page): string {
  return nextNodeName(page, "text");
}

function nextNodeName(page: Page, kind: Node["kind"]): string {
  // A polygon, a star and a path are stored as rectangles, and are not counted as such.
  const drawn = (node: Node) => Boolean(node.shape) || Boolean(node.surface?.network) || (node.surface?.curves?.length ?? 0) > 0;
  const count = page.nodes.filter((node) => node.kind === kind && !(kind === "rect" && drawn(node))).length;
  const n = count + 1;
  switch (kind) {
    case "frame":
      return translateNow("layer.defaultName.frame", { n });
    case "ellipse":
      return translateNow("layer.defaultName.ellipse", { n });
    case "text":
      return translateNow("layer.defaultName.text", { n });
    default:
      return translateNow("layer.defaultName.rect", { n });
  }
}

function defaultPaintForKind(kind: Node["kind"]): Paint {
  if (kind === "text") {
    return { kind: "solid", r: 0, g: 0, b: 0, a: 255 };
  }
  if (kind === "ellipse") {
    return { kind: "solid", r: 59, g: 130, b: 246, a: 255 };
  }
  return { kind: "solid", r: 255, g: 255, b: 255, a: 255 };
}

/**
 * Build a CreateNode batch for a root node on the requested page.
 * The command service uses `page_id` for parentless nodes; without it, it falls back to `pages[0]`.
 */
export function createNodeCommand(input: {
  document: Document;
  pageId: string;
  name: string;
  kind: Node["kind"];
  geometry: Rect;
  paint?: Paint;
  text?: TextBody | null;
  /** The layout grids a new frame starts with. */
  grids?: FrameLayoutGrid[];
}): NodeCommand {
  const pages = input.document.manifest.pages;
  if (pages.length === 0) {
    return { ok: false, message: translateNow("cmd.frame.documentHasNoPages") };
  }
  const page = pages.find((item) => item.id.value === input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.frame.pageIsNotInThis", { pageId: input.pageId }) };
  }
  const geometryError = validateGeometry(input.geometry);
  if (geometryError) return { ok: false, message: geometryError };
  if (input.name.trim().length === 0) {
    return { ok: false, message: translateNow("cmd.node.nodeNameIsEmpty") };
  }

  let textBody: TextBody | undefined;
  if (input.kind === "text") {
    textBody = input.text ?? {
      characters: "",
      font_size: DEFAULT_TEXT_FONT_SIZE,
      font_id: PINNED_FONT_ID,
    };
    const textError = validateTextBody(textBody);
    if (textError) {
      return { ok: false, message: textError.message };
    }
    if (textBody.font_size > MAX_COORDINATE) {
      return { ok: false, message: translateNow("cmd.node.textFontSizeExceedsThe") };
    }
  } else if (input.text != null) {
    const textError = validateTextBody(input.text);
    if (textError) {
      return { ok: false, message: textError.message };
    }
    textBody = input.text;
  }

  const id = createId();
  const node: Node = {
    id,
    kind: input.kind,
    name: input.name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { ...input.geometry, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: input.paint ?? defaultPaintForKind(input.kind),
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...(textBody !== undefined ? { text: textBody } : {}),
    ...(input.kind === "frame" && input.grids?.length ? { layout_grids: input.grids } : {}),
  };

  return {
    ok: true,
    nodeId: id.value,
    batch: {
      expected_revision: input.document.manifest.revision,
      operations: [{ kind: "CreateNode", node, page_id: parseId(input.pageId) }],
    },
  };
}

/**
 * Build a CreateNode batch for a root frame.
 */
export function createFrameCommand(input: {
  document: Document;
  pageId: string;
  name: string;
  geometry: Rect;
  grids?: FrameLayoutGrid[];
}): FrameCommand {
  const built = createNodeCommand({ ...input, kind: "frame" });
  if (!built.ok) return { ok: false, message: built.message };
  return { ok: true, nodeId: built.nodeId, batch: built.batch };
}

/**
 * Build a CreateNode batch for a root rectangle.
 */
export function createRectCommand(input: {
  document: Document;
  pageId: string;
  name: string;
  geometry: Rect;
}): NodeCommand {
  return createNodeCommand({ ...input, kind: "rect" });
}

/**
 * Build a CreateNode batch for a root ellipse.
 */
export function createEllipseCommand(input: {
  document: Document;
  pageId: string;
  name: string;
  geometry: Rect;
  paint?: Paint;
}): NodeCommand {
  return createNodeCommand({ ...input, kind: "ellipse" });
}

/**
 * Build a CreateNode batch for a root text node using the pinned font.
 */
export function createTextCommand(input: {
  document: Document;
  pageId: string;
  name: string;
  geometry: Rect;
  text?: TextBody;
  paint?: Paint;
}): NodeCommand {
  return createNodeCommand({ ...input, kind: "text" });
}

export function validateGeometry(rect: Rect): string | null {
  const values = [rect.x, rect.y, rect.width, rect.height];
  if (values.some((value) => !Number.isFinite(value))) return translateNow("cmd.frame.frameGeometryIsNotFinite");
  if (rect.width < 1 || rect.height < 1) return translateNow("cmd.frame.frameIsSmallerThan1");
  if (values.some((value) => Math.abs(value) > MAX_COORDINATE)) {
    return translateNow("cmd.frame.frameGeometryExceedsTheCoordinate");
  }
  return null;
}
