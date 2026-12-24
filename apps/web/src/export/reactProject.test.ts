// M4-02.02: the exported React project must build, not only parse. The build test unpacks the
// generated files into a temp dir and runs the repo's own toolchain (tsc + vite) with node_modules
// linked from apps/web, so it is offline and uses exactly the pinned versions (asserted below).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportNodeCss, exportReactProject, REACT_PROJECT_DEPENDENCIES, REACT_PROJECT_DEV_DEPENDENCIES } from "@layouthero/export";

function node(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 7, y: 9, width: 100, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: null,
    surface: null,
    ...over,
  } as Node;
}

export function projectDocument(title = "Landing <Hero> & co"): Document {
  const frame = node("frame-1", {
    kind: "frame",
    name: "Hero",
    geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    layout: { kind: "row", gap: 8, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start" },
    paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
    token_bindings: { fill: parseId("tok-bg") },
    children: [parseId("text.a:b"), parseId("btn-1"), parseId("ell-1")],
  } as Partial<Node>);
  const text = node("text.a:b", {
    kind: "text",
    name: "Heading",
    parent_id: parseId("frame-1"),
    text: { characters: 'He said "hi" <b>', font_size: 18, font_id: "inter-regular-4.0" },
  } as Partial<Node>);
  const button = node("btn-1", { name: "Buy", parent_id: parseId("frame-1"), semantic_role: "button" } as Partial<Node>);
  const ellipse = node("ell-1", { kind: "ellipse", parent_id: parseId("frame-1"), visible: false });
  const second = node("root-2", { kind: "frame", geometry: { x: 0, y: 320, width: 200, height: 50, rotation: 0.5 } });
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title,
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes: [frame, text, button, ellipse, second], ordered_root_ids: [frame.id, second.id] }],
      active_branch: null,
      revision: 3,
    },
    tokens: [{ id: parseId("tok-bg"), name: "bg", kind: { kind: "color" }, value: { r: 1, g: 2, b: 3, a: 255 } }],
    components: [],
  } as unknown as Document;
}

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function unpack(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "lh-react-project-"));
  dirs.push(dir);
  for (const file of exportReactProject(projectDocument()).files) {
    const target = path.join(dir, file.path);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.content);
  }
  return dir;
}

describe("exportReactProject", () => {
  it("is byte-identical for the same document and sorted by path", () => {
    const a = exportReactProject(projectDocument());
    const b = exportReactProject(projectDocument());
    expect(JSON.stringify(a.files)).toBe(JSON.stringify(b.files));
    const paths = a.files.map((file) => file.path);
    expect(paths).toEqual([...paths].sort());
    expect(paths).toEqual(
      expect.arrayContaining(["package.json", "index.html", "README.md", "src/main.tsx", "src/App.tsx", "src/components/Document.tsx", "src/styles.css", "vite.config.ts", "tsconfig.json"]),
    );
    expect(JSON.stringify(a.files)).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:/);
  });

  it("pins exact versions, only of dependencies the web app already uses", () => {
    const pkg = JSON.parse(exportReactProject(projectDocument()).files.find((f) => f.path === "package.json")!.content) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
      scripts: Record<string, string>;
    };
    const web = JSON.parse(readFileSync(path.join(webDir, "package.json"), "utf8")) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    const used = { ...web.dependencies, ...web.devDependencies };
    for (const [name, version] of [...Object.entries(pkg.dependencies), ...Object.entries(pkg.devDependencies)]) {
      expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
      expect(used[name], `${name} must already be used by apps/web`).toBeDefined();
      const installed = JSON.parse(readFileSync(path.join(webDir, "node_modules", name, "package.json"), "utf8")) as { version: string };
      expect(installed.version, `${name} pin must equal the version the repo builds with`).toBe(version);
    }
    expect(pkg.dependencies).toEqual(REACT_PROJECT_DEPENDENCIES);
    expect(pkg.devDependencies).toEqual(REACT_PROJECT_DEV_DEPENDENCIES);
    expect(pkg.scripts.build).toContain("vite build");
  });

  it("README states the run commands and the index escapes the title", () => {
    const files = exportReactProject(projectDocument()).files;
    const readme = files.find((f) => f.path === "README.md")!.content;
    expect(readme).toContain("npm install");
    expect(readme).toContain("npm run build");
    expect(files.find((f) => f.path === "index.html")!.content).toContain("<title>Landing &lt;Hero&gt; &amp; co</title>");
  });

  it("typechecks and builds with the repo toolchain in a clean temp dir (offline)", () => {
    const dir = unpack();
    symlinkSync(path.join(webDir, "node_modules"), path.join(dir, "node_modules"), "dir");
    const run = (script: string, args: string[]) =>
      spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: "utf8", timeout: 120_000 });
    const tsc = run(path.join(webDir, "node_modules/typescript/bin/tsc"), ["--noEmit", "-p", "tsconfig.json"]);
    expect(`${tsc.stdout}${tsc.stderr}`, "tsc").toBe("");
    expect(tsc.status).toBe(0);
    const build = run(path.join(webDir, "node_modules/vite/bin/vite.js"), ["build"]);
    expect(build.status, `${build.stdout}\n${build.stderr}`).toBe(0);
    expect(existsSync(path.join(dir, "dist/index.html"))).toBe(true);
    const js = readdirJs(path.join(dir, "dist/assets"));
    expect(js).toContain("He said");
  }, 180_000);
});

function readdirJs(dir: string): string {
  const out = spawnSync("sh", ["-c", `cat ${JSON.stringify(dir)}/*.js`], { encoding: "utf8", maxBuffer: 20_000_000 });
  return out.stdout;
}

describe("exportNodeCss", () => {
  it("returns exactly the rule the HTML export writes for every node", () => {
    const doc = projectDocument();
    const sheet = exportHtml(doc, { format: "html", width: 1440 }).files.find((f) => f.path.endsWith(".css"))!.content;
    const map = exportNodeCss(doc, { format: "html", width: 1440 });
    expect([...map.keys()].sort()).toEqual(["btn-1", "ell-1", "frame-1", "root-2", "text.a:b"]);
    for (const entry of map.values()) {
      expect(sheet, entry.nodeId).toContain(entry.css);
    }
    const frame = map.get("frame-1")!;
    expect(frame.declarations.some((d) => d.source === "token" && d.tokenId === "tok-bg" && d.property === "background-color")).toBe(true);
    expect(frame.selector).toBe(".lh-frame-1");
    expect(map.get("text.a:b")!.css).toContain("position: relative");
  });
});
