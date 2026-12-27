import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId, unpackArchiveBytes, type Document, type Node } from "@layouthero/core";
import { cmdBundle, cmdExport, main } from "./index";

vi.setConfig({ testTimeout: 60_000 });

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

const node = (id: string, over: Partial<Node>): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 48, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10_000, 10_000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

function secretDocument(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "Secret",
      created_at: "2026-12-22T00:00:00.000Z", updated_at: "2026-12-22T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{
        id: parseId("page-1"), name: "Home", ordered_root_ids: [parseId("root"), parseId("secret-frame"), parseId("conf-frame")],
        nodes: [
          node("root", { children: [parseId("public-text")] }),
          node("public-text", { kind: "text", parent_id: parseId("root"), text: { characters: "Hello", font_size: 14, font_id: "inter-regular-4.0" } }),
          node("secret-frame", { name: "SECRET frame", semantic_role: "private", children: [parseId("secret-text")] }),
          node("secret-text", { kind: "text", parent_id: parseId("secret-frame"), text: { characters: "SECRET words", font_size: 14, font_id: "inter-regular-4.0" } }),
          node("conf-frame", { kind: "rect", name: "SECRET confidential", semantic_role: "confidential" }),
        ],
      }],
    },
    tokens: [],
    components: [],
  } as unknown as Document;
}

function publicDocument(): Document {
  const document = secretDocument();
  document.manifest.pages[0]!.nodes = document.manifest.pages[0]!.nodes.filter((n) => !["secret-frame", "secret-text", "conf-frame"].includes(n.id.value));
  document.manifest.pages[0]!.ordered_root_ids = [parseId("root")];
  return document;
}

async function captured<T>(run: () => Promise<T>): Promise<{ result: T; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((line: unknown) => void out.push(String(line)));
  const error = vi.spyOn(console, "error").mockImplementation((line: unknown) => void err.push(String(line)));
  try {
    return { result: await run(), out: out.join("\n"), err: err.join("\n") };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

function walk(dir: string, base = ""): Array<{ path: string; bytes: Buffer }> {
  const entries: Array<{ path: string; bytes: Buffer }> = [];
  for (const entry of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) entries.push(...walk(dir, rel));
    else entries.push({ path: rel, bytes: fs.readFileSync(path.join(dir, rel)) });
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

const NOTICE = 'Left out 2 layers marked private or confidential: "SECRET frame" (page "Home"), "SECRET confidential" (page "Home"). Add --include-private to write them.';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-private-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("export leaves private layers out", () => {
  it("writes no SECRET, says so on stderr and counts leftOut in the JSON", async () => {
    const file = path.join(dir, "design.json");
    fs.writeFileSync(file, JSON.stringify(secretDocument()));
    const outDir = path.join(dir, "out");
    const { result, out, err } = await captured(() => cmdExport([file, "--target", "html", "--out", outDir]));
    expect(result).toBe(0);
    expect(JSON.parse(out)).toMatchObject({ format: "html", leftOut: 2 });
    expect(err).toContain(NOTICE);
    const files = walk(outDir);
    expect(files.length).toBeGreaterThan(0);
    for (const entry of files) expect(entry.bytes.toString("latin1"), entry.path).not.toContain("SECRET");
  });

  it("writes the private layers with --include-private and counts none left out", async () => {
    const file = path.join(dir, "design.json");
    fs.writeFileSync(file, JSON.stringify(secretDocument()));
    const outDir = path.join(dir, "out");
    const { result, out, err } = await captured(() => cmdExport([file, "--target", "html", "--out", outDir, "--include-private"]));
    expect(result).toBe(0);
    expect(JSON.parse(out)).toMatchObject({ leftOut: 0 });
    expect(err).not.toContain("Left out");
    expect(walk(outDir).some((entry) => entry.bytes.toString("latin1").includes("SECRET"))).toBe(true);
  });

  it("gives the same files with and without the flag when nothing is private", async () => {
    const file = path.join(dir, "design.json");
    fs.writeFileSync(file, JSON.stringify(publicDocument()));
    const plain = await captured(() => cmdExport([file, "--target", "html", "--out", path.join(dir, "plain")]));
    await captured(() => cmdExport([file, "--target", "html", "--out", path.join(dir, "included"), "--include-private"]));
    expect(JSON.parse(plain.out)).toMatchObject({ leftOut: 0 });
    expect(plain.err).not.toContain("Left out");
    const a = walk(path.join(dir, "plain"));
    const b = walk(path.join(dir, "included"));
    expect(b.map((entry) => entry.path)).toEqual(a.map((entry) => entry.path));
    for (const [index, entry] of a.entries()) expect(b[index]!.bytes.equals(entry.bytes), entry.path).toBe(true);
  });
});

describe("bundle leaves private layers out", () => {
  async function bundleFixture(extraArgs: string[] = []) {
    const file = path.join(dir, "design.json");
    fs.writeFileSync(file, JSON.stringify(secretDocument()));
    const reqPath = path.join(dir, "req.json");
    fs.writeFileSync(reqPath, JSON.stringify([{ id: "REQ-1", requirement: "Render the secret", frameId: "secret-frame" }]));
    const shot = path.join(dir, "shot.png");
    fs.writeFileSync(shot, PNG_1X1);
    const outDir = path.join(dir, "bundle");
    const capturedRun = await captured(() => cmdBundle([file, "--out", outDir, "--requirements", reqPath, "--screenshot", `secret-frame=${shot}`, ...extraArgs]));
    return { ...capturedRun, outDir };
  }

  it("reports a screenshot for a left-out frame as unmapped, without its name", async () => {
    const { err, outDir } = await bundleFixture();
    expect(err).toContain(NOTICE);
    const issues = JSON.parse(fs.readFileSync(path.join(outDir, "issues.json"), "utf8"));
    const unmapped = issues.issues.find((issue: any) => issue.ruleId === "REQUIREMENT_UNMAPPED");
    expect(unmapped).toBeDefined();
    expect(unmapped.message).not.toContain("SECRET");
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"));
    expect(manifest.requirementMapping[0].status).toBe("unmapped");
    expect(fs.existsSync(path.join(outDir, "screenshots/secret-frame.png"))).toBe(false);
    for (const entry of walk(outDir)) {
      if (entry.path === "archive.lhproj") continue;
      expect(entry.bytes.toString("latin1"), entry.path).not.toContain("SECRET");
    }
    const unpacked = await unpackArchiveBytes(new Uint8Array(fs.readFileSync(path.join(outDir, "archive.lhproj"))));
    expect(unpacked.ok).toBe(true);
    expect(JSON.stringify(unpacked.archive!.document)).not.toContain("SECRET");
  });

  it("gives the same bundle with and without the flag when nothing is private", async () => {
    const file = path.join(dir, "design.json");
    fs.writeFileSync(file, JSON.stringify(publicDocument()));
    const runBundle = async (name: string, extra: string[]) => {
      const outDir = path.join(dir, name);
      await captured(() => cmdBundle([file, "--out", outDir, ...extra]));
      return walk(outDir).filter((entry) => entry.path !== "metadata.json");
    };
    const plain = await runBundle("plain", []);
    const included = await runBundle("included", ["--include-private"]);
    expect(included.map((entry) => entry.path)).toEqual(plain.map((entry) => entry.path));
    for (const [index, entry] of plain.entries()) expect(included[index]!.bytes.equals(entry.bytes), entry.path).toBe(true);
  });

  it("writes the private frame and its screenshot with --include-private", async () => {
    const { outDir } = await bundleFixture(["--include-private"]);
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"));
    expect(manifest.requirementMapping[0].status).toBe("mapped");
    expect(fs.existsSync(path.join(outDir, "screenshots/secret-frame.png"))).toBe(true);
    const unpacked = await unpackArchiveBytes(new Uint8Array(fs.readFileSync(path.join(outDir, "archive.lhproj"))));
    expect(JSON.stringify(unpacked.archive!.document)).toContain("SECRET");
  });
});

const BUTTON = `import type { Element } from "../jsx";
export interface ButtonProps { label: string; tone: "calm" | "loud"; wide?: boolean; }
export function Button({ label, tone, wide }: ButtonProps): Element {
  return <button data-tone={tone} data-wide={wide}>{label}</button>;
}
`;
const JSX = `export type Element = { tag: unknown; props: Record<string, unknown> };
export namespace JSX { export type Element = { tag: unknown; props: Record<string, unknown> }; export interface IntrinsicElements { [name: string]: Record<string, unknown> } }
export const Fragment = "fragment";
export const jsx = (tag: unknown, props: Record<string, unknown>): Element => (typeof tag === "function" ? tag(props) : { tag, props });
export const jsxs = jsx;
`;

describe("code propose leaves private layers out", () => {
  it("generates no SECRET without the flag, and includes it with it", async () => {
    const repo = path.join(dir, "repo");
    const design = path.join(dir, "design.json");
    const mapping = path.join(dir, "mapping.json");
    const change = path.join(dir, "change.json");
    fs.mkdirSync(repo);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Ada Example", "-c", "user.email=ada@example.com", ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
    git("init", "-q", "-b", "main");
    fs.mkdirSync(path.join(repo, "src/components"), { recursive: true });
    fs.writeFileSync(path.join(repo, "src/components/Button.tsx"), BUTTON);
    fs.writeFileSync(path.join(repo, "src/jsx.ts"), JSX);
    git("add", "-A");
    git("commit", "-q", "-m", "start");
    const button = (id: string, parent: string, caption: string) => node(id, { kind: "instance", parent_id: parseId(parent), component_ref: parseId("cmp-button"), overrides: { Caption: caption }, variant: { Tone: "calm" } });
    const document: Document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "Pricing",
        created_at: "2026-12-22T00:00:00.000Z", updated_at: "2026-12-22T00:00:00.000Z", active_branch: null, revision: 1,
        pages: [{
          id: parseId("page-1"), name: "Home", ordered_root_ids: [parseId("root")],
          nodes: [
            node("root", { children: [parseId("buy"), parseId("secret-frame")] }),
            button("buy", "root", "Buy now"),
            node("secret-frame", { name: "SECRET frame", parent_id: parseId("root"), semantic_role: "private", children: [parseId("secret-buy")] }),
            button("secret-buy", "secret-frame", "SECRET caption"),
          ],
        }],
      },
      tokens: [],
      components: [{
        id: parseId("cmp-button"), name: "Button", root_node_id: parseId("tpl"), overrides_whitelist: [],
        nodes: [
          node("tpl", { children: [parseId("tpl-label")] }),
          node("tpl-label", { kind: "text", parent_id: parseId("tpl"), text: { characters: "Label", font_size: 16, font_id: "inter-regular-4.0" } }),
        ],
        variant_axes: [{ name: "Tone", values: ["calm", "loud"] }],
        variants: [{ combination: { Tone: "calm" }, properties: {} }, { combination: { Tone: "loud" }, properties: {} }],
        properties: [{ name: "Caption", type: "text", default: "Label", target: "tpl-label.text.characters" }],
      }],
    } as unknown as Document;
    fs.writeFileSync(design, JSON.stringify(document));
    fs.writeFileSync(mapping, JSON.stringify({ components: [{ designId: "cmp-button", path: "src/components/Button.tsx", exportName: "Button", props: { label: "Caption", tone: "Tone" } }] }));
    const propose = (...more: string[]) => main(["code", "propose", design, "--repo", repo, "--mapping", mapping, "--into", "src/pages/Pricing.tsx", "--branch", "layouthero/pricing", "--out", change, ...more]);
    await captured(() => main(["code", "check", design, "--repo", repo, "--mapping", mapping, "--pin"]));
    const plain = await captured(() => propose());
    expect(plain.result).toBe(0);
    expect(plain.err).toContain('Left out 1 layer marked private or confidential: "SECRET frame" (page "Home").');
    const generated = JSON.parse(fs.readFileSync(change, "utf8")).files[0].content;
    expect(generated).toContain("Buy now");
    expect(generated).not.toContain("SECRET");
    fs.rmSync(change);
    const included = await captured(() => propose("--include-private"));
    expect(included.result).toBe(0);
    expect(included.err).not.toContain("Left out");
    expect(JSON.parse(fs.readFileSync(change, "utf8")).files[0].content).toContain("SECRET caption");
  });
});
