// `layouthero code`: compare the components of a design with the components of a local repository,
// and turn a page into one commit on a new local branch that a person has read and confirmed.
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { documentInUse, hiddenLayers, resolveInstance, type Document, type Node } from "@layouthero/core";
import {
  buildMappingManifest,
  createMappingReadGate,
  MAPPING_READ_SCOPE,
  parseComponentPropContract,
  projectToCode,
  type ComponentMappingRecord,
  type DesignComponentUsage,
  type RepositoryReadAccess,
} from "@layouthero/handoff";
import type { ApprovalTerminal } from "./approvals";
import { many, need, one } from "./args";
import { safeText } from "./changePreview";
import { assertBranch, assertRepoPath, gitIdentity, LocalRepository, MAX_FILE_BYTES, type FileChange } from "./repository";
import { writeNew } from "./writeFiles";

const MAX_INPUT_BYTES = 16 * 1024 * 1024;
const MAX_FILES = 500;

interface MappingEntry {
  designId: string;
  path: string;
  exportName: string;
  /** Code property -> name of the design property or variant axis that fills it. */
  props: Record<string, string>;
  commit: string;
  ref: string;
}

export interface CodeInstance {
  id: string;
  name: string;
  page: string;
  component_id: string;
  component: string;
  /** Opens the page in LayoutHero with this layer selected. */
  link: string;
  values: Record<string, unknown>;
}

export interface CodeProblem {
  code: string;
  component: string;
  message: string;
  instances: CodeInstance[];
}

export interface CodeCheck {
  ref: string;
  commit: string;
  components: Array<{ component: string; path: string; export: string; instances: number; status: "ready" | "blocked" }>;
  problems: CodeProblem[];
  usages: DesignComponentUsage[];
  records: ComponentMappingRecord[];
  /** Components whose only problem is that the mapping was confirmed for another commit. */
  pinnable: string[];
}

interface CodeChange {
  schema: "layouthero-code-change-v1";
  base_branch: string;
  base_commit: string;
  branch: string;
  message: string;
  files: FileChange[];
}

function readJson(path: string): any {
  if (statSync(path).size > MAX_INPUT_BYTES) throw new Error(`${path} is too large`);
  return JSON.parse(readFileSync(path, "utf8"));
}

const text = (value: unknown, what: string): string => {
  if (typeof value !== "string" || value.length === 0) throw new Error(`mapping: ${what} must be text`);
  return value;
};

function parseMapping(raw: any): MappingEntry[] {
  if (!Array.isArray(raw?.components)) throw new Error('mapping: expected {"components": [...]}');
  return raw.components.map((entry: any, index: number) => {
    const at = `components[${index}]`;
    const path = text(entry?.path, `${at}.path`);
    assertRepoPath(path);
    const exportName = text(entry?.exportName, `${at}.exportName`);
    if (!/^[A-Z][A-Za-z0-9_$]*$/.test(exportName)) throw new Error(`mapping: ${at}.exportName is not a component name`);
    const props = Array.isArray(entry.props)
      ? Object.fromEntries(entry.props.map((name: unknown) => [text(name, `${at}.props`), name as string]))
      : Object.fromEntries(Object.entries(entry.props ?? {}).map(([name, from]) => [name, text(from, `${at}.props.${name}`)]));
    for (const name of Object.keys(props)) if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error(`mapping: ${at}.props has a bad property name`);
    return { designId: text(entry.designId, `${at}.designId`), path, exportName, props, commit: String(entry.commit ?? ""), ref: String(entry.ref ?? "") };
  });
}

/** Visible component instances in drawing order. `page` is a page name or id; without it every page counts. */
export function codeInstances(document: Document, page: string | undefined, app: string): CodeInstance[] {
  const pages = document.manifest.pages.filter((entry) => page === undefined || entry.id.value === page || entry.name === page);
  if (pages.length === 0) throw new Error(`no page "${safeText(page ?? "")}" in the design`);
  if (page !== undefined && pages.length > 1) throw new Error(`more than one page is called "${safeText(page)}"; use its id`);
  const names = new Map(document.components.map((component) => [component.id.value, component.name]));
  const hidden = hiddenLayers(document);
  const out: CodeInstance[] = [];
  for (const entry of pages) {
    const nodes = new Map(entry.nodes.map((node) => [node.id.value, node]));
    const visit = (node: Node | undefined): void => {
      if (!node || hidden(node)) return;
      if (node.component_ref) {
        const resolved = resolveInstance(documentInUse(document), node);
        const id = node.component_ref.value;
        out.push({
          id: node.id.value,
          name: node.name,
          page: entry.name,
          component_id: id,
          component: names.get(id) ?? id,
          link: `${app}/p/${encodeURIComponent(document.manifest.project_id.value)}/design/${encodeURIComponent(entry.id.value)}?node=${encodeURIComponent(node.id.value)}`,
          values: { ...resolved.variant, ...resolved.property_values },
        });
        return;
      }
      for (const child of node.children) visit(nodes.get(child.value));
    };
    for (const root of entry.ordered_root_ids) visit(nodes.get(root.value));
  }
  return out;
}

export function checkCode(document: Document, mapping: MappingEntry[], repo: RepositoryReadAccess, options: { page?: string; app?: string } = {}): CodeCheck {
  const instances = codeInstances(document, options.page, options.app ?? "");
  if (instances.length === 0) throw new Error("the design has no visible component instances");
  const problems: CodeProblem[] = [];
  const pinnable: string[] = [];
  const usages: DesignComponentUsage[] = [];
  const components: CodeCheck["components"] = [];
  const records = mapping.map(({ props, ...record }) => ({ ...record, props: Object.keys(props) }));
  const ids = [...new Set(instances.map((instance) => instance.component_id))];
  const manifest = buildMappingManifest({
    designIds: ids,
    mappings: records,
    repo,
    permission: createMappingReadGate({ actorId: "cli-owner", scopes: [MAPPING_READ_SCOPE] }),
  });

  for (const id of ids) {
    const used = instances.filter((instance) => instance.component_id === id);
    const component = used[0]!.component;
    const before = problems.length;
    const report = (code: string, message: string, where = used): void => {
      problems.push({ code, component, message, instances: where });
    };
    const entry = mapping.find((candidate) => candidate.designId === id);
    const found = manifest.mappings.find((candidate) => candidate.designId === id);
    if (!entry || !found) {
      report("NOT_MAPPED", "no code component is named for it in the mapping file");
    } else {
      const stale = found.issues.filter((issue) => issue.code.startsWith("MAPPING_STALE"));
      for (const issue of found.issues) if (!stale.includes(issue)) report(issue.code, issue.message);
      if (stale.length > 0) {
        if (stale.length === found.issues.length) pinnable.push(id);
        report("NOT_CONFIRMED_FOR_THIS_COMMIT", entry.commit
          ? `confirmed for ${entry.ref} ${entry.commit}, the repository is at ${repo.getRef()} ${repo.getCommit()}`
          : "the mapping names no commit yet");
      }
      const source = found.issues.some((issue) => /^(PATH|EXPORT|MAPPING_AMBIG)/.test(issue.code)) ? null : repo.readFile(found.repositoryPath);
      const contract = source === null ? null : parseComponentPropContract(source, entry.exportName);
      if (source !== null && contract === null) report("PROPS_UNKNOWN", `the properties of ${entry.exportName} cannot be read from ${found.repositoryPath}`);
      for (const instance of used) {
        const props: Record<string, unknown> = {};
        for (const [name, from] of Object.entries(entry.props)) {
          if (Object.hasOwn(instance.values, from)) props[name] = instance.values[from];
          else report("DESIGN_PROPERTY_MISSING", `the design component has no property "${from}" for ${name}`, [instance]);
        }
        const missing = (contract ?? []).filter((prop) => prop.required && !Object.hasOwn(props, prop.name)).map((prop) => prop.name);
        if (missing.length > 0) report("REQUIRED_PROP_MISSING", `${entry.exportName} needs ${missing.join(", ")}`, [instance]);
        usages.push({ usage_id: instance.id, design_id: id, props });
      }
    }
    components.push({ component, path: entry?.path ?? "", export: entry?.exportName ?? "", instances: used.length, status: problems.length === before ? "ready" : "blocked" });
  }
  const order = new Map(instances.map((instance, index) => [instance.id, index]));
  usages.sort((a, b) => order.get(a.usage_id)! - order.get(b.usage_id)!);
  return { ref: repo.getRef(), commit: repo.getCommit(), components, problems, usages, records, pinnable };
}

const SYMBOL_GONE = new Set(["EXPORT_MISSING", "PATH_MISSING"]);

function printCheck(check: CodeCheck, print: (line: string) => void): void {
  print(`Repository: branch ${check.ref}, commit ${check.commit}`);
  for (const item of check.components) {
    const target = item.path ? ` -> ${safeText(item.path)}#${safeText(item.export)}` : "";
    print(`  ${item.status === "ready" ? "ready  " : "blocked"} ${safeText(item.component)}${target} (${item.instances} on the page)`);
  }
  for (const problem of check.problems) {
    print("");
    print(`${SYMBOL_GONE.has(problem.code) ? "REMOVED FROM THE CODE" : problem.code}: ${safeText(problem.component)}: ${safeText(problem.message)}`);
    for (const instance of problem.instances) print(`  layer "${safeText(instance.name)}" on page "${safeText(instance.page)}": ${safeText(instance.link)}`);
  }
}

function appAddress(args: string[]): string {
  const value = one(args, "--app");
  if (value === undefined) return "";
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("--app must be the web address of LayoutHero");
  return url.origin;
}

function openCheck(document: Document, args: string[], repository: LocalRepository) {
  const branch = one(args, "--base") ?? repository.currentBranch();
  const commit = repository.branch(branch);
  if (!commit) throw new Error(`no local branch "${branch}"`);
  const mappingPath = need(args, "--mapping");
  const raw = readJson(mappingPath);
  const access = repository.at(branch, commit);
  const app = appAddress(args);
  const check = checkCode(document, parseMapping(raw), access, { app, ...(one(args, "--page") ? { page: one(args, "--page") } : {}) });
  return { branch, commit, mappingPath, raw, access, check };
}

/** `code check`: which components of the design exist in the code. Writes only with --pin, and only the mapping file. */
export function runCheck(document: Document, args: string[], print: (line: string) => void): boolean {
  const repository = new LocalRepository(need(args, "--repo"));
  try {
    const { branch, commit, mappingPath, raw, check } = openCheck(document, args, repository);
    printCheck(check, print);
    if (!args.includes("--pin") || check.pinnable.length === 0) return check.problems.length === 0;
    for (const entry of raw.components) {
      if (check.pinnable.includes(entry.designId)) Object.assign(entry, { commit, ref: branch });
    }
    const temporary = `${mappingPath}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(raw, null, 2)}\n`, { flag: "wx" });
    renameSync(temporary, mappingPath);
    print("");
    print(`Confirmed ${check.pinnable.length} component(s) for ${branch} ${commit} in ${mappingPath}`);
    return check.problems.every((problem) => problem.code === "NOT_CONFIRMED_FOR_THIS_COMMIT");
  } finally {
    repository.close();
  }
}

/** Text files of a folder the person names, for example an export. Links are refused. */
function includeFolder(spec: string): FileChange[] {
  const split = spec.lastIndexOf("=");
  if (split <= 0) throw new Error("--include must be <folder>=<path in the repository>");
  const files: FileChange[] = [];
  const walk = (dir: string, to: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const from = join(dir, entry.name);
      const path = `${to}/${entry.name}`;
      if (entry.isDirectory()) walk(from, path);
      else if (!entry.isFile()) throw new Error(`${safeText(from)} is a link or a special file and is not included`);
      else {
        if (lstatSync(from).size > MAX_FILE_BYTES) throw new Error(`${safeText(from)} is larger than ${MAX_FILE_BYTES} bytes`);
        if (files.length >= MAX_FILES) throw new Error(`more than ${MAX_FILES} files`);
        try {
          files.push({ path, content: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(from)) });
        } catch {
          throw new Error(`${safeText(from)} is not a text file and is not included`);
        }
      }
    }
  };
  walk(resolve(spec.slice(0, split)), spec.slice(split + 1).replace(/\/+$/, ""));
  return files;
}

/** `code propose`: writes a change file outside the repository. The repository itself is only read. */
export function runPropose(document: Document, args: string[], print: (line: string) => void): boolean {
  const out = need(args, "--out");
  const branch = need(args, "--branch");
  const into = need(args, "--into");
  assertBranch(branch);
  assertRepoPath(into);
  if (existsSync(out)) throw new Error(`${out} already exists; choose another name`);
  const repository = new LocalRepository(need(args, "--repo"));
  try {
    const { branch: base, commit, access, check } = openCheck(document, args, repository);
    printCheck(check, print);
    if (check.problems.length > 0) {
      print("");
      print("Nothing was generated. Fix the points above first.");
      return false;
    }
    repository.assertNewBranch(branch);
    const message = one(args, "--message") ?? `Add ${document.manifest.title} from LayoutHero`;
    const result = projectToCode({
      document,
      usages: check.usages,
      mappings: check.records,
      repo: access,
      permission: createMappingReadGate({ actorId: "cli-owner", scopes: [MAPPING_READ_SCOPE] }),
      target_path: into,
      jsx_component: one(args, "--component") ?? "DesignPage",
      proposal: { id: "cli", task_id: "cli", base_branch: base, base_commit: commit, target_branch: branch, commit_message: message },
    });
    if (!result.ok) {
      print("");
      print(`Nothing was generated. ${result.code}: ${safeText(result.message)}`);
      return false;
    }
    const files = [...result.files.map((file) => ({ path: file.path, content: file.after })), ...many(args, "--include").flatMap(includeFolder)];
    for (const file of files) assertRepoPath(file.path);
    const change: CodeChange = { schema: "layouthero-code-change-v1", base_branch: base, base_commit: commit, branch, message, files };
    writeNew(out, Buffer.from(`${JSON.stringify(change, null, 2)}\n`));
    print("");
    print(`Change for ${files.length} file(s) written to ${out}. The repository is unchanged.`);
    print(`Read the diff and decide: layouthero code apply ${out} --repo ${need(args, "--repo")}`);
    return true;
  } finally {
    repository.close();
  }
}

function parseChange(raw: any): CodeChange {
  if (raw?.schema !== "layouthero-code-change-v1" || !Array.isArray(raw.files) || raw.files.length === 0 || raw.files.length > MAX_FILES) throw new Error("not a LayoutHero code change file");
  for (const key of ["base_branch", "base_commit", "branch", "message"]) if (typeof raw[key] !== "string" || !raw[key]) throw new Error(`change file: ${key} is missing`);
  for (const file of raw.files) {
    if (typeof file?.path !== "string" || typeof file.content !== "string") throw new Error("change file: every file needs a path and content");
    assertRepoPath(file.path);
  }
  assertBranch(raw.base_branch);
  assertBranch(raw.branch);
  return raw;
}

const printable = (line: string): string => line.split("\t").map(safeText).join("\t");

/** `code apply`: shows repository, branch, commit and exact diff, asks a person, then makes one new local branch. */
export async function runApply(args: string[], terminal: ApprovalTerminal, author?: { name: string; email: string }): Promise<boolean> {
  const { print } = terminal;
  const change = parseChange(readJson(args[0] ?? ""));
  const only = many(args, "--only");
  for (const path of only) if (!change.files.some((file) => file.path === path)) throw new Error(`the change has no file "${safeText(path)}"`);
  const files = only.length > 0 ? change.files.filter((file) => only.includes(file.path)) : change.files;
  const repository = new LocalRepository(need(args, "--repo"));
  try {
    const baseMoved = (): boolean => {
      const now = repository.branch(change.base_branch);
      if (now === change.base_commit) return false;
      print(`BASE CHANGED: ${change.base_branch} was at ${safeText(change.base_commit)} when this change was made and is now at ${now ?? "(deleted)"}.`);
      print("Nothing was written. Run code propose again to refresh the change.");
      return true;
    };
    if (baseMoved()) return false;
    repository.assertNewBranch(change.branch);
    const who = author ?? gitIdentity();
    const request = { base: change.base_commit, files, message: change.message, author: who, at: Math.floor(Date.now() / 1000) };
    const prepared = repository.prepare(request);
    print(`Repository:  ${safeText(repository.root)}`);
    print(`Based on:    ${change.base_branch} ${change.base_commit}`);
    print(`New branch:  ${change.branch}`);
    print(`Commit:      ${prepared.commit}`);
    print(`Author:      ${safeText(`${who.name} <${who.email}>`)}`);
    print(`Message:     ${safeText(change.message)}`);
    print(`Files:       ${files.length} of ${change.files.length}`);
    for (const file of change.files) print(`  ${files.includes(file) ? "write" : "leave"} ${safeText(file.path)}`);
    print("");
    for (const line of prepared.diff.replace(/\n$/, "").split("\n")) print(printable(line));
    print("");
    if (!terminal.interactive) throw new Error("NOT_INTERACTIVE: only a person at a terminal can confirm this; nothing was written");
    const phrase = `write ${change.branch}`;
    const answer = await terminal.ask(`This makes the local branch above and changes nothing else. Type "${phrase}" to confirm: `);
    if (answer.trim() !== phrase) {
      print("Not confirmed. Nothing was written.");
      return false;
    }
    if (baseMoved()) return false;
    repository.createBranch(change.branch, prepared, request);
    print(`Written: branch ${change.branch} at ${prepared.commit}. Your working folder, index and other branches are unchanged.`);
    print("No tests were run on this code, nothing was pushed and no pull request was opened.");
    return true;
  } finally {
    repository.close();
  }
}
