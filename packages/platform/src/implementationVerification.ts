// Implementation verification — AI17 (M9-02).
// Compares implementation renders against a pinned design revision only after
// required fonts are available and animations are settled. Differences are
// localized to the design component at each viewport width; unavailable fonts
// or unsettled animations mark the comparison unreliable instead of passing.

import type { Document } from "@layouthero/core";
import {
  compareRgba,
  type PixelDiffOptions,
  type PixelDiffResult,
} from "./websiteAdapter";

export interface FontAvailabilityReport {
  loaded: string[];
  unavailable?: string[];
}

export interface AnimationStabilityReport {
  settled: boolean;
  pending?: string[];
}

export interface ImplementationCapture {
  width: number;
  height: number;
  reference_rgba: Uint8Array;
  implementation_rgba: Uint8Array;
  fonts: FontAvailabilityReport;
  animations: AnimationStabilityReport;
}

export interface ComponentRegionInput {
  viewport_width: number;
  component_id: string;
  node_id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImplementationVerificationInput {
  pinned_revision: number;
  document: Document;
  captures: ImplementationCapture[];
  tolerance?: PixelDiffOptions;
  component_regions?: ComponentRegionInput[];
}

export interface UnreliabilityReason {
  code: "FONT_UNAVAILABLE" | "ANIMATIONS_NOT_SETTLED";
  message: string;
  font_id?: string;
  pending?: string[];
}

export interface ChangedBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ComponentDifference {
  width: number;
  component_id: string;
  node_id: string;
  changed_pixels: number;
  changed_bounds: ChangedBounds;
  diff_pct: number;
}

export interface WidthVerificationResult {
  width: number;
  height: number;
  status: "match" | "diff" | "unreliable";
  reliable: boolean;
  unreliability_reasons: UnreliabilityReason[];
  diff: PixelDiffResult | null;
  changed_pixels: number;
  changed_bounds: ChangedBounds | null;
  differences: ComponentDifference[];
}

export interface ImplementationVerificationReport {
  schema: "layouthero.implementation-verification.v1";
  pinned_revision: number;
  required_fonts: string[];
  widths_checked: number[];
  reliable: boolean;
  verified: boolean;
  status: "verified" | "differences_detected" | "unreliable";
  results: WidthVerificationResult[];
  summary: {
    total_widths: number;
    matched_widths: number;
    widths_with_differences: number;
    unreliable_widths: number;
    differing_components: Array<{
      width: number;
      component_id: string;
      node_id: string;
      changed_pixels: number;
    }>;
  };
}

export type ImplementationVerificationResult =
  | { ok: true; report: ImplementationVerificationReport }
  | {
      ok: false;
      error: {
        code:
          | "INVALID_INPUT"
          | "PINNED_REVISION_MISMATCH"
          | "DUPLICATE_WIDTH"
          | "CAPTURE_SIZE_MISMATCH";
        message: string;
      };
    };

interface InternalRegion {
  component_id: string;
  node_id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function requiredFontsFromDocument(document: Document): string[] {
  const fonts = new Set<string>();
  const addNodes = (nodes: Array<Document["manifest"]["pages"][number]["nodes"][number]>) => {
    for (const node of nodes) {
      if (node.text && "font_id" in node.text && typeof node.text.font_id === "string") {
        fonts.add(node.text.font_id);
      }
    }
  };
  for (const page of document.manifest.pages) addNodes(page.nodes);
  for (const component of document.components) addNodes(component.nodes);
  return Array.from(fonts).sort();
}

function deriveRegionsForWidth(
  document: Document,
  width: number,
  overrides: ComponentRegionInput[] | undefined,
): InternalRegion[] {
  if (overrides && overrides.length > 0) {
    return overrides
      .filter((region) => region.viewport_width === width)
      .map((region) => ({
        component_id: region.component_id,
        node_id: region.node_id,
        x: region.x,
        y: region.y,
        width: region.width,
        height: region.height,
      }));
  }
  const componentNames = new Map(
    document.components.map((component) => [component.id.value, component.name]),
  );
  const regions: InternalRegion[] = [];
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (!node.visible) continue;
      if (node.parent_id === null && node.children.length > 0) continue;
      const componentId = node.component_ref
        ? componentNames.get(node.component_ref.value) ?? node.component_ref.value
        : node.id.value;
      regions.push({
        component_id: componentId,
        node_id: node.id.value,
        x: node.geometry.x,
        y: node.geometry.y,
        width: node.geometry.width,
        height: node.geometry.height,
      });
    }
  }
  return regions;
}

interface PixelDiffGeometry {
  changed_pixels: number;
  changed_bounds: ChangedBounds | null;
  component_pixels: Map<number, { changed: number; minX: number; minY: number; maxX: number; maxY: number }>;
}

function distanceToRegion(px: number, py: number, region: InternalRegion): number {
  const cx = Math.max(region.x, Math.min(px, region.x + region.width - 1));
  const cy = Math.max(region.y, Math.min(py, region.y + region.height - 1));
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

function analyzeDiff(
  reference: Uint8Array,
  candidate: Uint8Array,
  width: number,
  height: number,
  tolerance: number,
  regions: InternalRegion[],
): PixelDiffGeometry {
  let changedPixels = 0;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = -1;
  let maxY = -1;
  const componentPixels = new Map<
    number,
    { changed: number; minX: number; minY: number; maxX: number; maxY: number }
  >();
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      let differs = false;
      for (let channel = 0; channel < 4; channel += 1) {
        if (Math.abs(reference[offset + channel]! - candidate[offset + channel]!) > tolerance) {
          differs = true;
          break;
        }
      }
      if (!differs) continue;
      changedPixels += 1;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (regions.length === 0) continue;
      let bestIndex = -1;
      let bestContainArea = Number.POSITIVE_INFINITY;
      for (let i = 0; i < regions.length; i += 1) {
        const region = regions[i]!;
        if (
          x >= region.x &&
          x < region.x + region.width &&
          y >= region.y &&
          y < region.y + region.height
        ) {
          const area = region.width * region.height;
          if (area < bestContainArea) {
            bestContainArea = area;
            bestIndex = i;
          }
        }
      }
      if (bestIndex === -1) {
        let bestDistance = Number.POSITIVE_INFINITY;
        for (let i = 0; i < regions.length; i += 1) {
          const distance = distanceToRegion(x, y, regions[i]!);
          if (distance < bestDistance) {
            bestDistance = distance;
            bestIndex = i;
          }
        }
      }
      if (bestIndex === -1) continue;
      const entry = componentPixels.get(bestIndex) ?? {
        changed: 0,
        minX: Number.POSITIVE_INFINITY,
        minY: Number.POSITIVE_INFINITY,
        maxX: -1,
        maxY: -1,
      };
      entry.changed += 1;
      if (x < entry.minX) entry.minX = x;
      if (y < entry.minY) entry.minY = y;
      if (x > entry.maxX) entry.maxX = x;
      if (y > entry.maxY) entry.maxY = y;
      componentPixels.set(bestIndex, entry);
    }
  }
  return {
    changed_pixels: changedPixels,
    changed_bounds:
      changedPixels > 0
        ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
        : null,
    component_pixels: componentPixels,
  };
}

/**
 * Compare implementation renders against a pinned design revision per width.
 * Fonts and animation stability are checked before any pixel comparison.
 */
export function verifyImplementation(
  input: ImplementationVerificationInput,
): ImplementationVerificationResult {
  const { document, pinned_revision } = input;
  if (!Number.isInteger(pinned_revision) || pinned_revision < 0) {
    return {
      ok: false,
      error: { code: "INVALID_INPUT", message: "pinned_revision must be a non-negative integer." },
    };
  }
  if (document.manifest.revision !== pinned_revision) {
    return {
      ok: false,
      error: {
        code: "PINNED_REVISION_MISMATCH",
        message: `Document revision ${document.manifest.revision} does not match pinned revision ${pinned_revision}.`,
      },
    };
  }
  if (!Array.isArray(input.captures) || input.captures.length === 0) {
    return {
      ok: false,
      error: { code: "INVALID_INPUT", message: "At least one width capture is required." },
    };
  }
  const seenWidths = new Set<number>();
  for (const capture of input.captures) {
    if (!Number.isInteger(capture.width) || capture.width <= 0 || !Number.isInteger(capture.height) || capture.height <= 0) {
      return {
        ok: false,
        error: { code: "INVALID_INPUT", message: "Capture width and height must be positive integers." },
      };
    }
    if (seenWidths.has(capture.width)) {
      return {
        ok: false,
        error: { code: "DUPLICATE_WIDTH", message: `Duplicate capture width ${capture.width}.` },
      };
    }
    seenWidths.add(capture.width);
    const expectedLength = capture.width * capture.height * 4;
    if (
      capture.reference_rgba.length !== expectedLength ||
      capture.implementation_rgba.length !== expectedLength
    ) {
      return {
        ok: false,
        error: {
          code: "CAPTURE_SIZE_MISMATCH",
          message: `RGBA buffers at width ${capture.width} must have length ${expectedLength}.`,
        },
      };
    }
  }

  const requiredFonts = requiredFontsFromDocument(document);
  const tolerance = input.tolerance?.channelTolerance ?? 16;
  const results: WidthVerificationResult[] = [];
  for (const capture of input.captures) {
    const reasons: UnreliabilityReason[] = [];
    const loaded = new Set(capture.fonts.loaded);
    const unavailable = new Set(capture.fonts.unavailable ?? []);
    for (const fontId of requiredFonts) {
      if (!loaded.has(fontId) || unavailable.has(fontId)) {
        reasons.push({
          code: "FONT_UNAVAILABLE",
          font_id: fontId,
          message: `Required font "${fontId}" is unavailable at width ${capture.width}; comparison is unreliable.`,
        });
      }
    }
    if (!capture.animations.settled) {
      reasons.push({
        code: "ANIMATIONS_NOT_SETTLED",
        message: `Animations were not settled at width ${capture.width}; comparison is unreliable.`,
        ...(capture.animations.pending ? { pending: [...capture.animations.pending] } : {}),
      });
    }
    if (reasons.length > 0) {
      results.push({
        width: capture.width,
        height: capture.height,
        status: "unreliable",
        reliable: false,
        unreliability_reasons: reasons,
        diff: null,
        changed_pixels: 0,
        changed_bounds: null,
        differences: [],
      });
      continue;
    }
    const diff = compareRgba(
      capture.reference_rgba,
      capture.implementation_rgba,
      capture.width,
      capture.height,
      {
        channelTolerance: input.tolerance?.channelTolerance ?? 16,
        maxDiffPct: input.tolerance?.maxDiffPct ?? 0,
      },
    );
    const regions = deriveRegionsForWidth(document, capture.width, input.component_regions);
    const geometry = analyzeDiff(
      capture.reference_rgba,
      capture.implementation_rgba,
      capture.width,
      capture.height,
      tolerance,
      regions,
    );
    const totalPixels = capture.width * capture.height;
    const differences: ComponentDifference[] = [];
    for (const [index, pixels] of geometry.component_pixels.entries()) {
      const region = regions[index]!;
      differences.push({
        width: capture.width,
        component_id: region.component_id,
        node_id: region.node_id,
        changed_pixels: pixels.changed,
        changed_bounds: {
          x: pixels.minX,
          y: pixels.minY,
          width: pixels.maxX - pixels.minX + 1,
          height: pixels.maxY - pixels.minY + 1,
        },
        diff_pct: totalPixels === 0 ? 0 : (pixels.changed / totalPixels) * 100,
      });
    }
    differences.sort(
      (a, b) => b.changed_pixels - a.changed_pixels || a.component_id.localeCompare(b.component_id),
    );
    results.push({
      width: capture.width,
      height: capture.height,
      status: geometry.changed_pixels > 0 ? "diff" : "match",
      reliable: true,
      unreliability_reasons: [],
      diff,
      changed_pixels: geometry.changed_pixels,
      changed_bounds: geometry.changed_bounds,
      differences,
    });
  }

  results.sort((a, b) => a.width - b.width);
  const unreliableWidths = results.filter((result) => !result.reliable).length;
  const differingResults = results.filter((result) => result.status === "diff");
  const matchedWidths = results.filter((result) => result.status === "match").length;
  const reliable = unreliableWidths === 0;
  const verified = reliable && differingResults.length === 0;
  const status: ImplementationVerificationReport["status"] = !reliable
    ? "unreliable"
    : differingResults.length > 0
      ? "differences_detected"
      : "verified";
  const differingComponents = results.flatMap((result) =>
    result.differences.map((difference) => ({
      width: result.width,
      component_id: difference.component_id,
      node_id: difference.node_id,
      changed_pixels: difference.changed_pixels,
    })),
  );
  return {
    ok: true,
    report: {
      schema: "layouthero.implementation-verification.v1",
      pinned_revision,
      required_fonts: requiredFonts,
      widths_checked: results.map((result) => result.width),
      reliable,
      verified,
      status,
      results,
      summary: {
        total_widths: results.length,
        matched_widths: matchedWidths,
        widths_with_differences: differingResults.length,
        unreliable_widths: unreliableWidths,
        differing_components: differingComponents,
      },
    },
  };
}
