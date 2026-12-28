// V5-F14: what the controls of an export row do to it. Kept apart from React, so that it is tested on its own.
import { normalizedExportRow, type ExportRow } from "@layouthero/core";

const scaleOf = (row: ExportRow): number | null => (row.size === undefined ? 1 : row.size.by === "scale" ? row.size.value : null);

/**
 * For a press that takes away the last item of a list, buttons and all: the button that adds to the section takes
 * the focus, which would else fall to the page.
 */
export const focusSectionAdd = (from: Element): void => from.closest(".lh-inspector-part")?.querySelector<HTMLButtonElement>(".lh-inspector-add")?.focus();

/** The suffix of a scale, as files of several sizes are usually told apart. */
const suffixOf = (scale: number): string => `@${scale}x`;

/** The row a press on "add" makes: the next of 1x, 2x and 3x that is not there. */
export function nextRow(rows: readonly ExportRow[]): ExportRow {
  const scales = new Set(rows.filter((row) => row.format !== "svg").map(scaleOf));
  const free = [1, 2, 3].find((scale) => !scales.has(scale));
  return free === undefined || free === 1 ? {} : { size: { by: "scale", value: free }, suffix: suffixOf(free) };
}

export function offeredSuffix(row: ExportRow): string | null {
  const scale = scaleOf(row);
  return row.suffix || scale === null || scale === 1 ? null : suffixOf(scale);
}

/** The row with the fields changed, without what the new format cannot have. */
export function withField(row: ExportRow, change: Partial<ExportRow>): ExportRow {
  const next: ExportRow = { ...row, ...change };
  const format = next.format ?? "png";
  if (format === "jpg" && next.background === "transparent") delete next.background;
  if (format !== "webp") delete next.lossless;
  // An SVG scales by itself, and is written without a quality, as a PDF is.
  if (format === "svg") delete next.size;
  if (format === "svg" || format === "pdf") delete next.quality;
  if (format !== "svg") delete next.svg;
  if (format !== "pdf") delete next.pdf;
  return normalizedExportRow(next);
}
