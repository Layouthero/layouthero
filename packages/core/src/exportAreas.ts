// ED20 — named export areas (clipping rectangles independent of the content tree).
// Pure command builders and file-name planning; rasterization lives in the web/export layer.
import { createId, type Document, type ExportArea, type ExportAreaRect, type Id } from "./index";
import type { Batch } from "./commands";

export const MAX_EXPORT_AREA_NAME_LENGTH = 80;
export const EXPORT_AREA_SCALES = [0.5, 1, 2, 3, 4] as const;
export type ExportAreaScale = (typeof EXPORT_AREA_SCALES)[number];

export type ExportAreaCommandResult =
  | { ok: true; areaId: string; batch: Batch }
  | { ok: false; message: string };

export function validateExportAreaName(
  raw: string,
): { ok: true; name: string } | { ok: false; message: string } {
  const name = raw.trim();
  if (name.length === 0) {
    return { ok: false, message: "The name of an export area cannot be empty." };
  }
  if (name.length > MAX_EXPORT_AREA_NAME_LENGTH) {
    return {
      ok: false,
      message: `The name of an export area can have at most ${MAX_EXPORT_AREA_NAME_LENGTH} characters.`,
    };
  }
  return { ok: true, name };
}

export function validateExportAreaRect(
  raw: unknown,
): { ok: true; rect: ExportAreaRect } | { ok: false; message: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, message: "The rectangle of the export area is not valid." };
  }
  const value = raw as Record<string, unknown>;
  const rect: ExportAreaRect = { x: 0, y: 0, width: 0, height: 0 };
  for (const field of ["x", "y", "width", "height"] as const) {
    const num = value[field];
    if (typeof num !== "number" || !Number.isFinite(num)) {
      return { ok: false, message: `The field ${field} of the export area must be a finite number.` };
    }
    if (Math.abs(num) > 1_000_000_000) {
      return { ok: false, message: `The field ${field} of the export area is past the coordinate limit.` };
    }
    rect[field] = num;
  }
  if (rect.width <= 0 || rect.height <= 0) {
    return { ok: false, message: "The width and height of an export area must be greater than zero." };
  }
  return { ok: true, rect };
}

function idInUse(document: Document, id: Id): boolean {
  if (
    document.manifest.document_id.value === id.value ||
    document.manifest.project_id.value === id.value
  ) {
    return true;
  }
  if (
    document.manifest.pages.some(
      (page) =>
        page.id.value === id.value ||
        page.nodes.some((node) => node.id.value === id.value) ||
        (page.sections?.some((section) => section.id.value === id.value) ?? false) ||
        (page.export_areas?.some((area) => area.id.value === id.value) ?? false),
    )
  ) {
    return true;
  }
  if (document.tokens.some((token) => token.id.value === id.value)) return true;
  return document.components.some(
    (component) =>
      component.id.value === id.value || component.nodes.some((node) => node.id.value === id.value),
  );
}

export function findPage(document: Document, pageId: string) {
  return document.manifest.pages.find((page) => page.id.value === pageId) ?? null;
}

/** `label` is the word the caller uses for an area, in the language of its interface. */
export function nextExportAreaName(document: Document, pageId: string, label = "Area"): string {
  const page = findPage(document, pageId);
  const used = new Set((page?.export_areas ?? []).map((area) => area.name));
  let index = 1;
  while (used.has(`${label} ${index}`)) index += 1;
  return `${label} ${index}`;
}

export function createExportAreaCommand(input: {
  document: Document;
  pageId: string;
  name?: string;
  rect: ExportAreaRect;
  id?: Id;
}): ExportAreaCommandResult {
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: `Page ${input.pageId} is not part of this document.` };
  const validatedName = validateExportAreaName(input.name ?? nextExportAreaName(input.document, input.pageId));
  if (!validatedName.ok) return validatedName;
  const validatedRect = validateExportAreaRect(input.rect);
  if (!validatedRect.ok) return validatedRect;
  let id = input.id ?? createId();
  if (input.id && idInUse(input.document, id)) {
    return { ok: false, message: `The export area ID ${id.value} already exists.` };
  }
  if (!input.id) {
    while (idInUse(input.document, id)) id = createId();
  }
  return {
    ok: true,
    areaId: id.value,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `create-export-area:${id.value}`,
      operations: [
        {
          kind: "CreateExportArea",
          page_id: page.id,
          id,
          name: validatedName.name,
          rect: validatedRect.rect,
        },
      ],
    },
  };
}

export function updateExportAreaCommand(input: {
  document: Document;
  pageId: string;
  areaId: string;
  name?: string;
  rect?: ExportAreaRect;
}): ExportAreaCommandResult {
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: `Page ${input.pageId} is not part of this document.` };
  const area = page.export_areas?.find((item) => item.id.value === input.areaId);
  if (!area) return { ok: false, message: `Export area ${input.areaId} is not on this page.` };
  if (input.name === undefined && input.rect === undefined) {
    return { ok: false, message: "No change to the export area." };
  }
  const patch: { name?: string; rect?: ExportAreaRect } = {};
  if (input.name !== undefined) {
    const validatedName = validateExportAreaName(input.name);
    if (!validatedName.ok) return validatedName;
    patch.name = validatedName.name;
  }
  if (input.rect !== undefined) {
    const validatedRect = validateExportAreaRect(input.rect);
    if (!validatedRect.ok) return validatedRect;
    patch.rect = validatedRect.rect;
  }
  return {
    ok: true,
    areaId: area.id.value,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `update-export-area:${area.id.value}:${input.document.manifest.revision}`,
      operations: [
        { kind: "UpdateExportArea", page_id: page.id, id: area.id, patch },
      ],
    },
  };
}

export function deleteExportAreaCommand(input: {
  document: Document;
  pageId: string;
  areaId: string;
}): ExportAreaCommandResult {
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: `Page ${input.pageId} is not part of this document.` };
  const area = page.export_areas?.find((item) => item.id.value === input.areaId);
  if (!area) return { ok: false, message: `Export area ${input.areaId} is not on this page.` };
  return {
    ok: true,
    areaId: area.id.value,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `delete-export-area:${area.id.value}:${input.document.manifest.revision}`,
      operations: [{ kind: "DeleteExportArea", page_id: page.id, id: area.id }],
    },
  };
}

/** Safe file stem for an export area name: the letters and digits of any language, `_` and `-`, as in the name of a project file. */
export function sanitizeExportAreaFileBase(rawName: string): string {
  const cleaned = rawName
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "_")
    .replace(/_+/g, "_");
  // Cut first: the cut must not leave a dash at the end, nor half of a letter.
  return Array.from(cleaned).slice(0, 60).join("").replace(/^[_-]+|[_-]+$/g, "") || "area";
}

/**
 * Resolve a duplicate export area name to a distinct file name (case-insensitive)
 * so a second area never overwrites a file already produced in the same export.
 */
export function uniqueExportAreaFileName(
  rawName: string,
  usedNames: ReadonlySet<string> | Iterable<string>,
): string {
  const used = new Set<string>();
  for (const name of usedNames) used.add(name.toLowerCase());
  const base = sanitizeExportAreaFileBase(rawName);
  let candidate = `${base}.png`;
  let index = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${base}-${index}.png`;
    index += 1;
  }
  return candidate;
}

export interface ExportAreaRasterTarget {
  areaId: string;
  areaName: string;
  rect: ExportAreaRect;
  fileName: string;
  width: number;
  height: number;
  scale: ExportAreaScale;
}

export type ExportAreaTargetsResult =
  | { ok: true; pageId: string; pageName: string; scale: ExportAreaScale; targets: ExportAreaRasterTarget[] }
  | { ok: false; message: string };

export function planExportAreaTargets(input: {
  document: Document;
  pageId: string;
  scale: ExportAreaScale;
  areaIds?: readonly string[];
}): ExportAreaTargetsResult {
  if (!EXPORT_AREA_SCALES.includes(input.scale)) {
    return { ok: false, message: "The scale of an area export must be 0.5×, 1×, 2×, 3× or 4×." };
  }
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: `Page ${input.pageId} is not part of this document.` };
  const allAreas: ExportArea[] = page.export_areas ?? [];
  let areas = allAreas;
  if (input.areaIds && input.areaIds.length > 0) {
    const wanted = new Set(input.areaIds);
    areas = [];
    for (const areaId of input.areaIds) {
      const area = allAreas.find((item) => item.id.value === areaId);
      if (!area) {
        return { ok: false, message: `Export area ${areaId} was not found on page ${page.name}.` };
      }
      if (wanted.delete(areaId)) areas.push(area);
    }
  }
  const usedFileNames = new Set<string>();
  const targets: ExportAreaRasterTarget[] = [];
  for (const area of areas) {
    const checked = validateExportAreaRect(area.rect);
    if (!checked.ok) return checked;
    const width = Math.max(1, Math.round(checked.rect.width * input.scale));
    const height = Math.max(1, Math.round(checked.rect.height * input.scale));
    const fileName = uniqueExportAreaFileName(area.name, usedFileNames);
    usedFileNames.add(fileName);
    targets.push({
      areaId: area.id.value,
      areaName: area.name,
      rect: checked.rect,
      fileName,
      width,
      height,
      scale: input.scale,
    });
  }
  return {
    ok: true,
    pageId: page.id.value,
    pageName: page.name,
    scale: input.scale,
    targets,
  };
}
