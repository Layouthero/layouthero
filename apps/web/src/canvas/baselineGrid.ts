import { turnOf, type Turn } from "./layoutGrid.ts";
import {
  MAX_COORDINATE,
  PINNED_FONT_ID,
  effectiveArtworkTheme,
  isInter,
  resolveToken,
  type BaselineGrid,
  type Document,
  type Node,
  type Page,
} from "@layouthero/core";
import type { Rect, SceneBox } from "./types.ts";
import { translateNow } from "../i18n/index.ts";

export const MAX_BASELINE_LINES = 500;

export interface BaselineFontStatus {
  isFallbackMeasurement: boolean;
  reason: string | null;
  fontFamily: string | null;
  lineHeight: number | null;
}

export interface FrameBaselineLine {
  index: number;
  localY: number;
  worldY: number;
}

export interface FrameBaselineGridOverlay {
  nodeId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  offset: number;
  step: number;
  lines: FrameBaselineLine[];
  fontStatus: BaselineFontStatus;
  /** Absent when the frame stands upright. */
  turn?: Turn;
}

/** Check whether a typography font family maps to a bundled renderer font without fallback metrics. */
export function isRegisteredRendererFont(fontFamily: string): boolean {
  return isInter(fontFamily);
}

/** Validate baseline grid offset and step before committing a command. */
export function validateBaselineGridForFrame(
  grid: Pick<BaselineGrid, "offset" | "step">,
): { ok: true } | { ok: false; message: string } {
  if (!Number.isFinite(grid.offset) || grid.offset < 0 || grid.offset > MAX_COORDINATE) {
    return { ok: false, message: translateNow("cmd.baseline.punktPoczatkowyOffsetMusiByc") };
  }
  if (!Number.isFinite(grid.step) || grid.step <= 0 || grid.step > MAX_COORDINATE) {
    return { ok: false, message: translateNow("cmd.baseline.krokLiniiBazowychStepMusi") };
  }
  return { ok: true };
}

/** Evaluate linked typography token status and flag missing/unbundled fonts as fallback measurement. */
export function evaluateBaselineFontStatus(
  document: Document,
  grid: Pick<BaselineGrid, "typography_token_id">,
): BaselineFontStatus {
  const tokenId = grid.typography_token_id;
  if (!tokenId) {
    return {
      isFallbackMeasurement: false,
      reason: null,
      fontFamily: null,
      lineHeight: null,
    };
  }
  const resolved = resolveToken(document.tokens, tokenId, effectiveArtworkTheme(document));
  if (!resolved.ok || resolved.value.typed.kind !== "typography") {
    return {
      isFallbackMeasurement: true,
      reason: translateNow("cmd.baseline.brakujacyTokenStyluTekstuPomiar"),
      fontFamily: null,
      lineHeight: null,
    };
  }
  const typo = resolved.value.typed.value;
  if (!isRegisteredRendererFont(typo.font_family)) {
    return {
      isFallbackMeasurement: true,
      reason: translateNow("cmd.baseline.brakFontuPomiarZastepczySilnik", { fontFamily: typo.font_family, pinnedFontId: PINNED_FONT_ID }),
      fontFamily: typo.font_family,
      lineHeight: typo.line_height,
    };
  }
  return {
    isFallbackMeasurement: false,
    reason: null,
    fontFamily: typo.font_family,
    lineHeight: typo.line_height,
  };
}

/** Compute frame-local Y coordinates of baseline guide lines inside a frame height. */
export function computeFrameBaselinePositions(
  frameHeight: number,
  grid: Pick<BaselineGrid, "offset" | "step">,
): number[] {
  if (!Number.isFinite(frameHeight) || frameHeight <= 0) return [];
  if (!validateBaselineGridForFrame(grid).ok) return [];
  const positions: number[] = [];
  for (let k = 0; k < MAX_BASELINE_LINES; k += 1) {
    const localY = Math.round((grid.offset + k * grid.step) * 1e6) / 1e6;
    if (localY >= frameHeight) break;
    positions.push(localY);
  }
  return positions;
}

function isEffectiveNodeVisible(byId: Map<string, Node>, node: Node): boolean {
  let curr: Node | undefined = node;
  while (curr) {
    if (!curr.visible) return false;
    curr = curr.parent_id ? byId.get(curr.parent_id.value) : undefined;
  }
  return true;
}

/** Collect visible per-frame baseline overlays from canonical frame geometry + active scene boxes. */
export function collectVisibleBaselineGrids(
  document: Document,
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  rectOverride?: (nodeId: string) => Rect | null,
  rotationOverride?: (nodeId: string) => number,
): FrameBaselineGridOverlay[] {
  // K07 stage 4: runs on every viewport render; most pages have no visible baseline grid.
  if (!page.nodes.some((node) => node.kind === "frame" && node.baseline_grid?.visible)) return [];
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const sceneById = new Map((sceneNodes ?? []).map((node) => [node.id, node]));
  const overlays: FrameBaselineGridOverlay[] = [];

  for (const node of page.nodes) {
    if (node.kind !== "frame" || !node.baseline_grid || !node.baseline_grid.visible) continue;
    if (!isEffectiveNodeVisible(byId, node)) continue;
    const override = rectOverride ? rectOverride(node.id.value) : null;
    const sceneBox = sceneById.get(node.id.value);
    const box = override ?? sceneBox ?? node.geometry;
    const positions = computeFrameBaselinePositions(box.height, node.baseline_grid);
    if (positions.length === 0) continue;
    const fontStatus = evaluateBaselineFontStatus(document, node.baseline_grid);
    const turn = turnOf(box, rotationOverride?.(node.id.value) ?? (sceneBox ? sceneBox.rotation : node.geometry.rotation));
    overlays.push({
      ...(turn ? { turn } : {}),
      nodeId: node.id.value,
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      offset: node.baseline_grid.offset,
      step: node.baseline_grid.step,
      lines: positions.map((localY, index) => ({
        index,
        localY,
        worldY: box.y + localY,
      })),
      fontStatus,
    });
  }
  return overlays;
}
