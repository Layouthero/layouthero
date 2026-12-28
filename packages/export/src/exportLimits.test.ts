// V5-F14: more files than one export holds are refused with the numbers before anything is drawn; files that
// together are too large stop where they pass the limit.
import { describe, expect, it } from "vitest";
import { EXPORT_ZIP_LIMITS, type Document, type ExportEntry } from "@layouthero/core";
import { exportAll, type ExportAllInput } from "./exportAll";
import { handOver, type HandOverInput } from "./assetHandOver";
import type { HandOverFile } from "./assetPlan";

/** A renderer that fails the test when it is asked for anything. */
const untouched = new Proxy({}, { get: (_, name) => { throw new Error(`drawn: ${String(name)}`); } }) as ExportAllInput["renderer"];
const entries = (count: number) => Array.from({ length: count }, (_, at) => ({ path: `${at}.png`, name: `${at}` }) as ExportEntry);
const files = (count: number) => Array.from({ length: count }, (_, at) => ({ path: `${at}.png`, name: `${at}` }) as HandOverFile);

describe("limits of one export", () => {
  it("are 500 files and 512 MiB, and on a touch device 200 files and 128 MiB", () => {
    expect(EXPORT_ZIP_LIMITS).toEqual({ desktop: { files: 500, bytes: 512 * 1024 * 1024 }, touch: { files: 200, bytes: 128 * 1024 * 1024 } });
  });

  it.each([["desktop", 501, 500], ["touch", 201, 200]] as const)("refuse too many files before drawing (%s)", async (which, count, limit) => {
    const limits = EXPORT_ZIP_LIMITS[which];
    const write = () => { throw new Error("written"); };
    const all = await exportAll({ document: {} as Document, entries: entries(count), renderer: untouched } as unknown as ExportAllInput, { limits, write });
    const assets = await handOver({ document: {} as Document, files: files(count), assets: {}, renderer: untouched } as unknown as HandOverInput, { limits, write });
    for (const result of [all, assets]) {
      expect(result.ok).toBe(false);
      expect(!result.ok && result.message).toContain(`${count} files`);
      expect(!result.ok && result.message).toContain(`at most ${limit}`);
    }
  });
});
