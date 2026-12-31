// The command line and a file that says what a screen reader hears (`export.reading.1`).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import cases from "../../core/src/__fixtures__/screen-reader-cases.json";
import { main } from "./index";

const folders: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

function write(change: (raw: { manifest: Record<string, unknown> }) => void) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-reading-"));
  folders.push(folder);
  const raw = structuredClone(cases.document) as unknown as { manifest: Record<string, unknown> };
  change(raw);
  const file = path.join(folder, "design.json");
  fs.writeFileSync(file, JSON.stringify(raw));
  return file;
}

async function inspect(file: string): Promise<Record<string, unknown>> {
  const printed: string[] = [];
  vi.spyOn(console, "log").mockImplementation((value: unknown) => void printed.push(String(value)));
  expect(await main(["inspect", file])).toBe(0);
  return JSON.parse(printed.join("\n")) as Record<string, unknown>;
}

describe("layouthero inspect", () => {
  it("names the chosen languages, and says nothing of a file that has none", async () => {
    const chosen = await inspect(write((raw) => {
      raw.manifest.language = "pl";
      (raw.manifest.pages as Record<string, unknown>[])[1]!.language = "en-GB";
    }));
    expect(chosen).toMatchObject({ language: "pl", pageLanguages: { "page-2": "en-GB" } });
    const none = await inspect(write((raw) => {
      delete raw.manifest.language;
      for (const page of raw.manifest.pages as Record<string, unknown>[]) delete page.language;
    }));
    expect(none).not.toHaveProperty("language");
    expect(none).not.toHaveProperty("pageLanguages");
  });
});
