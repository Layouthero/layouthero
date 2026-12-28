// V5-F01: the command line and the MCP server refuse a project that needs a later build, by the name of
// the feature, and leave the file as it was; what they write declares its features.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeArchiveBytes, encodeArchiveBytes, unpackArchiveBytes } from "@layouthero/core";
import { buildMcpServeServer, cmdAudit, cmdBundle, cmdExport, cmdInspect, DocumentFile } from "./index";

const SET = fileURLToPath(new URL("../../core/src/__fixtures__/v4-baseline/", import.meta.url));
const FUTURE = "later.build.1";

let dir: string;
let said: string[];

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-v5-f01-")));
  said = [];
  vi.spyOn(console, "error").mockImplementation((line) => void said.push(String(line)));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const setFile = (name: string): Buffer => fs.readFileSync(path.join(SET, name));

/** A stored form as a later build would leave it: the same document with one more required feature. */
const newerJson = (): string => {
  const document = JSON.parse(setFile("text.json").toString());
  document.manifest.required_features = [...(document.manifest.required_features ?? []), FUTURE];
  return JSON.stringify(document);
};

/** The same for an archive: only the manifest entry changes. */
const newerArchive = (): Uint8Array =>
  encodeArchiveBytes(
    decodeArchiveBytes(new Uint8Array(setFile("text.lhproj"))).entries.map((entry) => {
      if (entry.name !== "manifest.json") return entry;
      const manifest = JSON.parse(new TextDecoder().decode(entry.data));
      manifest.required_features.push(FUTURE);
      return { name: entry.name, data: new TextEncoder().encode(JSON.stringify(manifest)) };
    }),
  );

/** The document of a set archive as a JSON design: the form `mcp serve` opens. */
const jsonDesign = async (name: string): Promise<Record<string, any>> =>
  (await unpackArchiveBytes(new Uint8Array(setFile(`${name}.lhproj`)))).archive!.document as any;

const newerFiles = (): Array<[string, Buffer]> =>
  (
    [
      ["future.json", Buffer.from(newerJson())],
      ["future.lhproj", Buffer.from(newerArchive())],
    ] as Array<[string, Buffer]>
  ).map(([name, bytes]) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, bytes);
    return [file, bytes];
  });

describe("a project that needs a later build", () => {
  it("is refused by name by every command and by the MCP server, and keeps its bytes", async () => {
    for (const [file, bytes] of newerFiles()) {
      for (const [name, run] of Object.entries({
        inspect: () => cmdInspect([file]),
        audit: () => cmdAudit([file]),
        export: () => cmdExport([file]),
        bundle: () => cmdBundle([file, "--out", path.join(dir, "out")]),
      })) {
        said = [];
        expect(await run(), `${name} ${path.basename(file)}`).not.toBe(0);
        expect(said.join("\n"), `${name} ${path.basename(file)}`).toContain(FUTURE);
      }
      await expect(buildMcpServeServer(file)).rejects.toThrow(FUTURE);
      expect(fs.readFileSync(file).equals(bytes)).toBe(true);
    }
    expect(fs.readdirSync(dir).sort()).toEqual(["future.json", "future.lhproj"]);
  });

  it("is refused by name on reload, and the running server writes nothing over it", async () => {
    const file = path.join(dir, "open.json");
    fs.writeFileSync(file, JSON.stringify(await jsonDesign("text")));
    const server = await buildMcpServeServer(file);
    const call = async (name: string): Promise<string> =>
      (await server.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } })))!;
    const bytes = newerJson();
    fs.writeFileSync(file, bytes);
    expect(await call("reload")).toContain(FUTURE);
    expect(fs.readFileSync(file, "utf-8")).toBe(bytes);
    server.close();
  });
});

describe("what the MCP server writes", () => {
  it("declares the features of a JSON design, as the stored form does", async () => {
    const expected: string[] = JSON.parse(setFile("layout.json").toString()).manifest.required_features;
    expect(expected.length).toBeGreaterThan(0);
    const document = await jsonDesign("layout");
    delete document.manifest.required_features;
    const file = path.join(dir, "layout.json");
    fs.writeFileSync(file, JSON.stringify(document));
    const design = new DocumentFile(file);
    design.save(await design.load());
    expect(JSON.parse(fs.readFileSync(file, "utf-8")).manifest.required_features).toEqual(expected);
  });

  it("keeps the bytes of a project of the last build when nothing changed", async () => {
    const names = [SET, path.join(SET, "../v41-layers"), path.join(SET, "../v41-fonts"), path.join(SET, "../v41-text-runs"), path.join(SET, "../v41-paragraphs"), path.join(SET, "../v41-lists"), path.join(SET, "../v41-chinese"), path.join(SET, "../v41-export"), path.join(SET, "../v41-icons"), path.join(SET, "../v41-emoji"), path.join(SET, "../v41-cjk")].flatMap((from) =>
      fs.readdirSync(from).filter((entry) => entry.endsWith(".lhproj") && !entry.startsWith("reused-")).map((entry) => path.join(from, entry)),
    );
    expect(names.length).toBeGreaterThanOrEqual(10);
    for (const source of names) {
      const file = path.join(dir, path.basename(source));
      fs.writeFileSync(file, fs.readFileSync(source));
      const design = new DocumentFile(file);
      design.save(await design.load());
      expect(fs.readFileSync(file).equals(fs.readFileSync(source)), source).toBe(true);
    }
  });
});
