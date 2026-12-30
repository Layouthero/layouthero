/**
 * AI14: the safe fix of one finding, offered for confirmation. The operations come from the same
 * functions Review's auto-fix uses; this adds the manual step for locked layers and the two pictures.
 */
import type { Document, Node, Operation, Page } from "@layouthero/core";
import {
  proposeAutoFix,
  proposeSafeCorrection,
  RESPONSIVE_PREVIEW_WIDTHS,
  type AutoFixChange,
  type QualityIssue,
} from "@layouthero/quality";
import { layersLeftOut, type RustRenderer } from "@layouthero/renderer";
import { assetDataUrl } from "../canvas/assetLayers.ts";
import { textCollisionProjector } from "../canvas/layoutProjections.ts";
import { turnedBounds } from "../canvas/turnedBox.ts";
import { layerWord } from "../i18n/shownName.ts";

/** Rules that can have a deterministic fix. */
export const FIXABLE_RULES: ReadonlySet<string> = new Set(["TEXT_OVERLAP", "CONTRAST_LOW", "KEYBOARD_PATH_MISSING"]);

export type FindingFix =
  | { kind: "fix"; operations: Operation[]; changes: AutoFixChange[]; baseRevision: number; width: number }
  | { kind: "locked"; lockedNames: string[]; move?: { name: string; y: number } }
  | { kind: "none" };

export function issueNodeIds(issue: QualityIssue): string[] {
  return issue.nodeIds?.map((id) => id.value) ?? (issue.nodeId ? [issue.nodeId.value] : []);
}

function findNode(document: Document, id: string): { page: Page; node: Node } | null {
  for (const page of document.manifest.pages) {
    const node = page.nodes.find((entry) => entry.id.value === id);
    if (node) return { page, node };
  }
  return null;
}

/** Locked layers among the finding's layers and their ancestors. */
function lockedNames(document: Document, ids: readonly string[]): string[] {
  const names = new Set<string>();
  for (const id of ids) {
    const found = findNode(document, id);
    if (!found) continue;
    const byId = new Map(found.page.nodes.map((node) => [node.id.value, node]));
    const seen = new Set<string>();
    for (let node: Node | undefined = found.node; node && !seen.has(node.id.value); ) {
      seen.add(node.id.value);
      if (node.locked) names.add(layerWord(node.name));
      node = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    }
  }
  return [...names];
}

/** First preview width at which the two colliding layers overlap: where the picture shows the problem. */
function findingWidth(document: Document, issue: QualityIssue, renderer: RustRenderer): number {
  const fallback = RESPONSIVE_PREVIEW_WIDTHS[RESPONSIVE_PREVIEW_WIDTHS.length - 1]!;
  const ids = issueNodeIds(issue);
  const frames = issue.ruleId === "TEXT_OVERLAP" ? frameDocument(document, ids) : null;
  if (!frames) return fallback;
  const [first, second] = ids;
  for (const width of RESPONSIVE_PREVIEW_WIDTHS) {
    const boxes = renderer.projectShapes(frames, width, Math.round((width * 9) / 16)).nodes;
    const a = boxes.find((box) => box.id === first);
    const b = boxes.find((box) => box.id === second);
    if (a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) {
      return width;
    }
  }
  return fallback;
}

export function proposeFindingFix(
  document: Document,
  issue: QualityIssue,
  renderer: RustRenderer,
): FindingFix {
  if (!FIXABLE_RULES.has(issue.ruleId)) return { kind: "none" };
  const width = findingWidth(document, issue, renderer);
  const locked = lockedNames(document, issueNodeIds(issue));
  if (issue.ruleId === "TEXT_OVERLAP") {
    const result = proposeSafeCorrection(document, issue, { project: textCollisionProjector(renderer) });
    if (!result.ok) {
      if (result.code !== "LOCKED_LAYER") return { kind: "none" };
      const step = result.manual_step;
      const moved = step ? findNode(document, step.node_ids[1]!)?.node.name : undefined;
      return {
        kind: "locked",
        lockedNames: locked,
        ...(moved !== undefined && step?.target_y !== undefined ? { move: { name: moved, y: step.target_y } } : {}),
      };
    }
  }
  if (locked.length > 0) return { kind: "locked", lockedNames: locked };
  const fix = proposeAutoFix(document, issue, { project: textCollisionProjector(renderer) });
  if (!fix) return { kind: "none" };
  return { kind: "fix", operations: fix.operations, changes: fix.changes, baseRevision: fix.baseRevision, width };
}

/** The document as it would be after the fix. For pictures only; nothing is stored. */
function withOperations(document: Document, operations: readonly Operation[]): Document {
  const patches = new Map<string, Record<string, unknown>>();
  for (const op of operations) if (op.kind === "UpdateNode") patches.set(op.id.value, op.patch as Record<string, unknown>);
  return {
    ...document,
    manifest: {
      ...document.manifest,
      pages: document.manifest.pages.map((page) => ({
        ...page,
        nodes: page.nodes.map((node) =>
          patches.has(node.id.value) ? ({ ...node, ...patches.get(node.id.value) } as Node) : node,
        ),
      })),
    },
  };
}

/** The finding's page, reduced to the root frames that hold its layers and without editor metadata. */
function frameDocument(document: Document, ids: readonly string[]): Document | null {
  const found = ids.map((id) => findNode(document, id)).find((entry) => entry !== null);
  if (!found) return null;
  const byId = new Map(found.page.nodes.map((node) => [node.id.value, node]));
  const rootOf = (id: string): string => {
    let node = byId.get(id);
    const seen = new Set<string>();
    while (node?.parent_id && !seen.has(node.id.value)) {
      seen.add(node.id.value);
      node = byId.get(node.parent_id.value);
    }
    return node?.id.value ?? id;
  };
  const roots = new Set(ids.map(rootOf));
  const { sections: _s, export_areas: _e, guides: _pg, prototype: _p, ...page } = found.page;
  return {
    ...document,
    manifest: {
      ...document.manifest,
      pages: [
        {
          ...page,
          ordered_root_ids: page.ordered_root_ids.filter((id) => roots.has(id.value)),
          nodes: page.nodes
            .filter((node) => roots.has(rootOf(node.id.value)))
            .map(({ layout_grids: _lg, baseline_grid: _bg, guides: _g, ...node }) => node),
        },
      ],
    },
  };
}

export interface FixPictures {
  width: number;
  before: string;
  after: string;
  /** Names of the layers that could not be drawn in one of them. */
  leftOut: string[];
}

/** Both states rendered by the engine at the finding's preview width, cropped to the same rectangle. */
export function renderFixPictures(
  document: Document,
  issue: QualityIssue,
  fix: Extract<FindingFix, { kind: "fix" }>,
  renderer: RustRenderer,
): FixPictures | null {
  const ids = issueNodeIds(issue);
  const before = frameDocument(document, ids);
  const after = frameDocument(withOperations(document, fix.operations), ids);
  if (!before || !after || !renderer.projectShapesRegion) return null;
  const height = Math.round((fix.width * 9) / 16);
  const scenes = [before, after].map((doc) => ({ doc, scene: renderer.projectShapes(doc, fix.width, height) }));
  const boxes = scenes.flatMap(({ scene }) => scene.nodes.map(turnedBounds));
  const missing = new Map(scenes.flatMap(({ doc, scene }) => layersLeftOut(doc, scene).map((layer) => [layer.id, layer.name] as const)));
  if (boxes.length === 0) return null;
  const left = Math.floor(Math.min(...boxes.map((box) => box.x)));
  const top = Math.floor(Math.min(...boxes.map((box) => box.y)));
  const region = {
    x: left,
    y: top,
    width: Math.min(2048, Math.max(1, Math.ceil(Math.max(...boxes.map((box) => box.x + box.width))) - left)),
    height: Math.min(2048, Math.max(1, Math.ceil(Math.max(...boxes.map((box) => box.y + box.height))) - top)),
  };
  const picture = (doc: Document): string | null => {
    const png = renderer.projectShapesRegion!(doc, fix.width, height, region).png;
    return png && png.byteLength > 0 ? assetDataUrl("image/png", png) : null;
  };
  const first = picture(before);
  const second = picture(after);
  return first && second ? { width: fix.width, before: first, after: second, leftOut: [...missing.values()] } : null;
}
