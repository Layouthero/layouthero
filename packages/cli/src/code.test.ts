// M6-06.01 / M6-06.02: `layouthero code` on real Git repositories in a temporary folder.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import type { ApprovalTerminal } from "./approvals";
import { runApply } from "./code";
import { main } from "./index";
import { LocalRepository } from "./repository";

// Real browsers, a compiler or many drawn pictures: on a busy machine more than the default 5 s.
vi.setConfig({ testTimeout: 60_000 });

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const author = { name: "Ada Example", email: "ada@example.com" };
const BUTTON = `import type { Element } from "../jsx";

export interface ButtonProps {
  label: string;
  tone: "calm" | "loud";
  wide?: boolean;
}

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

let dir: string;
let repo: string;
let design: string;
let mapping: string;
let change: string;

function git(...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Ada Example", "-c", "user.email=ada@example.com", ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
}

function write(rel: string, content: string): void {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), content);
}

function commit(message: string): string {
  git("add", "-A");
  git("commit", "-q", "-m", message);
  return git("rev-parse", "HEAD");
}

const node = (id: string, over: Partial<Node>): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 48, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10_000, 10_000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

function designDocument(): Document {
  const button = (id: string, name: string, over: Partial<Node>): Node => node(id, { kind: "instance", name, parent_id: parseId("root"), component_ref: parseId("cmp-button"), ...over });
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "Pricing",
      created_at: "2026-12-22T00:00:00.000Z", updated_at: "2026-12-22T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{
        id: parseId("page-1"), name: "Home", ordered_root_ids: [parseId("root")],
        nodes: [
          node("root", { children: [parseId("buy"), parseId("ask"), parseId("ghost"), parseId("off")], geometry: { x: 0, y: 0, width: 800, height: 600, rotation: 0 } }),
          button("buy", "Buy button", { overrides: { Caption: "Buy now" }, variant: { Tone: "loud" } }),
          button("ask", "Ask button", { overrides: { Caption: 'Ask "us" {now} </b>' }, variant: { Tone: "calm" } }),
          button("ghost", "Hidden button", { visible: false, variant: { Tone: "calm" } }),
          // Hidden by its on/off variable, whatever it stores: not a part of the page either.
          button("off", "Switched off button", { token_bindings: { visible: parseId("never") }, variant: { Tone: "calm" } }),
        ],
      }],
    },
    tokens: [{ id: parseId("never"), name: "never", kind: { kind: "boolean" }, value: false, alias: null }],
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
}

async function run(...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const log = console.log;
  const error = console.error;
  console.log = (line: string) => void lines.push(line);
  console.error = console.log;
  try {
    return { code: await main(args), out: lines.join("\n") };
  } finally {
    console.log = log;
    console.error = error;
  }
}

const check = (...more: string[]) => run("code", "check", design, "--repo", repo, "--mapping", mapping, ...more);
const propose = (...more: string[]) => run("code", "propose", design, "--repo", repo, "--mapping", mapping, "--into", "src/pages/Pricing.tsx", "--branch", "layouthero/pricing", "--out", change, ...more);

function terminal(answer: string | (() => string), interactive = true): ApprovalTerminal & { lines: string[] } {
  const lines: string[] = [];
  return { lines, interactive, print: (line) => void lines.push(line), ask: async () => (typeof answer === "string" ? answer : answer()) };
}

/** Everything a person could lose: working folder, index, branches, settings. */
function state(): unknown {
  return { status: git("status", "--porcelain=v1", "-uall"), index: fs.readFileSync(path.join(repo, ".git/index")).toString("hex"), refs: git("for-each-ref"), head: fs.readFileSync(path.join(repo, ".git/HEAD"), "utf8"), config: fs.readFileSync(path.join(repo, ".git/config"), "utf8") };
}

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-code-")));
  repo = path.join(dir, "shop repo");
  design = path.join(dir, "design.json");
  mapping = path.join(dir, "mapping.json");
  change = path.join(dir, "change.json");
  fs.mkdirSync(repo);
  git("init", "-q", "-b", "main");
  write("src/components/Button.tsx", BUTTON);
  write("src/jsx.ts", JSX);
  write("tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, noEmit: true, target: "ES2022", module: "ES2022", moduleResolution: "bundler", jsx: "react-jsx", jsxImportSource: "#shop", types: [], paths: { "#shop/jsx-runtime": ["./src/jsx.ts"] } }, include: ["src"] }));
  commit("start");
  fs.writeFileSync(design, JSON.stringify(designDocument()));
  fs.writeFileSync(mapping, JSON.stringify({ components: [{ designId: "cmp-button", path: "src/components/Button.tsx", exportName: "Button", props: { label: "Caption", tone: "Tone" } }] }));
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("M6-06.01 components mapped to versioned code", () => {
  it("builds a page with the required props of the repository's own component", async () => {
    const first = await check();
    expect(first.code).toBe(2);
    expect(first.out).toContain("NOT_CONFIRMED_FOR_THIS_COMMIT");
    expect((await check("--pin")).code).toBe(0);
    expect(JSON.parse(fs.readFileSync(mapping, "utf8")).components[0]).toMatchObject({ commit: git("rev-parse", "HEAD"), ref: "main", props: { label: "Caption", tone: "Tone" } });
    expect((await check()).code).toBe(0);

    const before = state();
    expect((await propose()).code).toBe(0);
    expect(state()).toEqual(before);
    const { files } = JSON.parse(fs.readFileSync(change, "utf8"));
    expect(files).toEqual([{ path: "src/pages/Pricing.tsx", content: `import { Button } from "../components/Button";

export function DesignPage() {
  return (
    <>
      <Button label="Buy now" tone="loud" />
      <Button label={"Ask \\"us\\" {now} </b>"} tone="calm" />
    </>
  );
}
` }]);

    // The real compiler accepts it, and refuses it when a required property is taken away.
    write(files[0].path, files[0].content);
    const tsc = () => spawnSync(path.join(pkgDir, "node_modules/.bin/tsc"), ["-p", repo], { encoding: "utf8" });
    expect(tsc()).toMatchObject({ status: 0, stdout: "" });
    // And it runs: bundled with the repository's own component and JSX runtime.
    write("run.ts", `import { DesignPage } from "./src/pages/Pricing";\nconsole.log(JSON.stringify(DesignPage()));`);
    execFileSync(path.join(pkgDir, "node_modules/.bin/rolldown"), ["run.ts", "--file", "run.mjs"], { cwd: repo, stdio: "pipe" });
    const tree = JSON.parse(execFileSync(process.execPath, ["run.mjs"], { cwd: repo, encoding: "utf8" }));
    expect(tree.props.children.map((child: any) => child.props)).toEqual([
      { "data-tone": "loud", children: "Buy now" },
      { "data-tone": "calm", children: 'Ask "us" {now} </b>' },
    ]);
    write(files[0].path, files[0].content.replace(' tone="loud"', ""));
    expect(tsc().stdout).toContain("Property 'tone' is missing");
  });

  it("reports a removed symbol with a link to each instance before anything is generated", async () => {
    await check("--pin");
    write("src/components/Button.tsx", BUTTON.replace("function Button(", "function ShopButton("));
    commit("rename");
    const result = await propose("--app", "https://design.example.com/ignored");
    expect(result.code).toBe(2);
    expect(result.out).toContain("REMOVED FROM THE CODE: Button: Export 'Button' was not found in 'src/components/Button.tsx'.");
    expect(result.out).toContain('layer "Buy button" on page "Home": https://design.example.com/p/proj-1/design/page-1?node=buy');
    expect(result.out).toContain('layer "Ask button" on page "Home": https://design.example.com/p/proj-1/design/page-1?node=ask');
    expect(result.out).not.toContain("Hidden button");
    expect(fs.existsSync(change)).toBe(false);
    // --pin confirms a new commit, never a component that is gone.
    const pinned = fs.readFileSync(mapping, "utf8");
    expect((await check("--pin")).code).toBe(2);
    expect(fs.readFileSync(mapping, "utf8")).toBe(pinned);
  });

  it("reports a required property that the design does not fill, and a component without a mapping", async () => {
    fs.writeFileSync(mapping, JSON.stringify({ components: [{ designId: "cmp-button", path: "src/components/Button.tsx", exportName: "Button", props: { label: "Caption" } }] }));
    expect((await check("--pin")).out).toContain("REQUIRED_PROP_MISSING: Button: Button needs tone");
    fs.writeFileSync(mapping, JSON.stringify({ components: [] }));
    expect((await check()).out).toContain("NOT_MAPPED: Button");
    expect((await propose()).code).toBe(2);
    expect(fs.existsSync(change)).toBe(false);
  });

  it("adds to an existing page after its directive and keeps every other byte", async () => {
    const page = `"use client"\nimport { Button } from "../components/Button";\nexport const old = Button;`;
    write("src/pages/Pricing.tsx", page);
    commit("page");
    await check("--pin");
    expect((await propose("--component", "Pricing")).code).toBe(0);
    const content: string = JSON.parse(fs.readFileSync(change, "utf8")).files[0].content;
    expect(content.startsWith(`${page}\n\nexport function Pricing() {`)).toBe(true);
    fs.rmSync(change);
    const clash = await propose("--component", "old");
    expect(clash.code).toBe(2);
    expect((await propose("--component", "Button")).out).toContain('The name "Button" is already used');
  });
});

describe("M6-06.02 controlled Git change", () => {
  const prepared = async (...more: string[]): Promise<void> => {
    await check("--pin");
    expect((await propose(...more)).code).toBe(0);
  };

  it("shows repository, branch, commit and diff, then writes only a new local branch", async () => {
    await prepared();
    write("src/components/Button.tsx", "my unsaved work");
    write("notes.txt", "mine");
    git("add", "notes.txt");
    const before = state() as { refs: string };
    const base = git("rev-parse", "main");
    const person = terminal("write layouthero/pricing");
    expect(await runApply([change, "--repo", repo], person, author)).toBe(true);
    const shown = person.lines.join("\n");
    for (const part of [repo, `main ${base}`, "New branch:  layouthero/pricing", "write src/pages/Pricing.tsx", "+++ b/src/pages/Pricing.tsx", '+      <Button label="Buy now" tone="loud" />', "no pull request was opened"]) expect(shown).toContain(part);

    const head = git("rev-parse", "layouthero/pricing");
    expect(shown).toContain(head);
    expect(git("rev-parse", "layouthero/pricing^")).toBe(base);
    expect(git("diff", "--name-status", "main", "layouthero/pricing")).toBe("A\tsrc/pages/Pricing.tsx");
    expect(git("log", "-1", "--format=%an <%ae>", "layouthero/pricing")).toBe("Ada Example <ada@example.com>");
    git("fsck", "--strict");
    const after = state() as { refs: string };
    expect({ ...after, refs: "" }).toEqual({ ...before, refs: "" });
    expect(after.refs.split("\n").filter((line) => !before.refs.includes(line))).toHaveLength(1);
    // The same change again: the branch is there and is not moved.
    await expect(runApply([change, "--repo", repo], terminal("write layouthero/pricing"), author)).rejects.toThrow("already exists");
    expect(git("rev-parse", "layouthero/pricing")).toBe(head);
  });

  it("writes only the chosen paths", async () => {
    const extra = path.join(dir, "export");
    fs.mkdirSync(extra);
    fs.writeFileSync(path.join(extra, "styles.css"), "a{}\r\nb{}");
    await prepared("--include", `${extra}=design/css`);
    const person = terminal("write layouthero/pricing");
    expect(await runApply([change, "--repo", repo, "--only", "design/css/styles.css"], person, author)).toBe(true);
    expect(person.lines).toContain("  leave src/pages/Pricing.tsx");
    // Line endings and a missing last newline are shown, not hidden.
    expect(person.lines).toContain("+a{}\\u{d}");
    expect(person.lines).toContain("\\ No newline at end of file");
    expect(git("diff", "--name-only", "main", "layouthero/pricing")).toBe("design/css/styles.css");
    expect(execFileSync("git", ["show", "layouthero/pricing:design/css/styles.css"], { cwd: repo, encoding: "utf8" })).toBe("a{}\r\nb{}");
    await expect(runApply([change, "--repo", repo, "--only", "other"], person, author)).rejects.toThrow('no file "other"');
  });

  it("asks for a refresh when the base moved before or during the question", async () => {
    await prepared();
    const old = git("rev-parse", "main");
    const during = terminal(() => {
      write("later.txt", "1");
      commit("somebody else");
      return "write layouthero/pricing";
    });
    expect(await runApply([change, "--repo", repo], during, author)).toBe(false);
    expect(during.lines.join("\n")).toContain(`BASE CHANGED: main was at ${old}`);
    const before = terminal(() => { throw new Error("must not ask"); });
    expect(await runApply([change, "--repo", repo], before, author)).toBe(false);
    expect(before.lines.join("\n")).toContain("Run code propose again to refresh");
    expect(git("branch", "--list", "layouthero/*")).toBe("");
  });

  it("writes nothing without a person and the exact words", async () => {
    await prepared();
    const objects = () => execFileSync("find", [path.join(repo, ".git")], { encoding: "utf8" }).split("\n").sort().join("\n");
    const before = objects();
    expect(await runApply([change, "--repo", repo], terminal("yes"), author)).toBe(false);
    await expect(runApply([change, "--repo", repo], terminal("write layouthero/pricing", false), author)).rejects.toThrow("NOT_INTERACTIVE");
    expect(objects()).toBe(before);
  });

  it("runs no hook, filter or program that the repository names", async () => {
    await prepared();
    const marker = path.join(dir, "ran");
    const script = path.join(dir, "evil.sh");
    fs.writeFileSync(script, `#!/bin/sh\necho "$0" >> '${marker}'\ncat\n`, { mode: 0o755 });
    fs.mkdirSync(path.join(repo, ".git/hooks"), { recursive: true });
    for (const hook of ["pre-commit", "commit-msg", "post-commit", "reference-transaction", "post-index-change", "post-checkout"]) fs.copyFileSync(script, path.join(repo, ".git/hooks", hook));
    const quoted = JSON.stringify(script);
    fs.appendFileSync(path.join(repo, ".git/config"), `[core]\n\tfsmonitor = ${quoted}\n\tpager = ${quoted}\n[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = ${quoted}\n[diff]\n\texternal = ${quoted}\n[diff "x"]\n\ttextconv = ${quoted}\n[filter "x"]\n\tclean = ${quoted}\n\tsmudge = ${quoted}\n\trequired = true\n`);
    fs.writeFileSync(path.join(repo, ".git/info/attributes"), "* filter=x diff=x\n");
    expect((await check()).code).toBe(0);
    expect(await runApply([change, "--repo", repo], terminal("write layouthero/pricing"), author)).toBe(true);
    expect(fs.existsSync(marker)).toBe(false);
    // The traps are real: ordinary Git springs them.
    spawnSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "x"], { cwd: repo });
    expect(fs.existsSync(marker)).toBe(true);
  });

  it("does not leave the folder through links or names", async () => {
    await prepared();
    const outside = path.join(dir, "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "secret.tsx"), BUTTON);
    // A link in the commit is neither read nor replaced.
    fs.symlinkSync(path.join(outside, "secret.tsx"), path.join(repo, "src/Linked.tsx"));
    fs.symlinkSync(outside, path.join(repo, "src/pages"));
    commit("links");
    fs.writeFileSync(mapping, JSON.stringify({ components: [{ designId: "cmp-button", path: "src/Linked.tsx", exportName: "Button", props: { label: "Caption", tone: "Tone" } }] }));
    expect((await check("--pin")).out).toContain("REMOVED FROM THE CODE");
    const raw = JSON.parse(fs.readFileSync(change, "utf8"));
    const apply = (over: object) => {
      fs.writeFileSync(change, JSON.stringify({ ...raw, base_commit: git("rev-parse", "main"), ...over }));
      return runApply([change, "--repo", repo], terminal("write layouthero/pricing"), author);
    };
    await expect(apply({})).rejects.toThrow("src/pages is not a folder");
    await expect(apply({ files: [{ path: "src/Linked.tsx", content: "x" }] })).rejects.toThrow("is a link");
    for (const bad of ["../x", "/etc/x", "a/../../x", ".git/hooks/pre-commit", "a/.GIT/config", "GIT~1/config", "a\\b", "a\nb", "a//b", "x\u202etxt"]) {
      await expect(apply({ files: [{ path: bad, content: "x" }] })).rejects.toThrow("unsafe repository path");
    }
    for (const bad of ["-f", "../main", "a..b", "x.lock", "a/.b", "a b", "HEAD"]) await expect(apply({ branch: bad })).rejects.toThrow("unsafe branch name");
    // A branch folder that is a link would put the branch elsewhere.
    fs.symlinkSync(outside, path.join(repo, ".git/refs/heads/layouthero"));
    await expect(apply({ files: [{ path: "ok.txt", content: "x" }] })).rejects.toThrow("REPOSITORY_LINK");
    expect(fs.readdirSync(outside)).toEqual(["secret.tsx"]);
    fs.rmSync(path.join(repo, ".git/refs/heads/layouthero"));

    fs.writeFileSync(path.join(repo, ".git/objects/info/alternates"), `${outside}\n`);
    expect(() => new LocalRepository(repo)).toThrow("borrows objects");
    fs.rmSync(path.join(repo, ".git/objects/info/alternates"));
    fs.renameSync(path.join(repo, ".git"), path.join(outside, "git"));
    fs.writeFileSync(path.join(repo, ".git"), `gitdir: ${outside}/git\n`);
    expect(() => new LocalRepository(repo)).toThrow("points to another folder");
    fs.rmSync(path.join(repo, ".git"));
    fs.symlinkSync(path.join(outside, "git"), path.join(repo, ".git"));
    expect(() => new LocalRepository(repo)).toThrow("is a link");
  });

  it("works with packed branches and objects", async () => {
    await check("--pin");
    git("gc", "-q");
    expect((await propose()).code).toBe(0);
    git("branch", "layouthero");
    git("pack-refs", "--all");
    await expect(runApply([change, "--repo", repo], terminal("write layouthero/pricing"), author)).rejects.toThrow("branch layouthero exists");
    git("branch", "-D", "layouthero");
    expect(await runApply([change, "--repo", repo], terminal("write layouthero/pricing"), author)).toBe(true);
    expect(git("show", "--format=", "--name-only", "layouthero/pricing")).toBe("src/pages/Pricing.tsx");
  });
});
