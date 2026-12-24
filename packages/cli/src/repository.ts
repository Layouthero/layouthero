// A person's local Git repository for `layouthero code`: read files of one commit, show the exact diff
// of a change, and write that change as one commit on a NEW local branch.
//
// The repository is untrusted. Git therefore never opens it: every command runs in an own empty
// repository in a temporary folder that only borrows the object folder. So the hooks, filters, aliases
// and other settings of the repository cannot run, no remote is known, and the working folder, the
// index and existing branches are never written. Files are read from the commit, not from the disk, so
// a link cannot lead out of the folder.
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isSafeBranchName, type RepositoryReadAccess } from "@layouthero/handoff";
import { safeText } from "./changePreview";

export const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TREE_BYTES = 64 * 1024 * 1024;
const SHA = /^[0-9a-f]{40}$/;

export interface FileChange {
  path: string;
  content: string;
}

export interface PreparedCommit {
  commit: string;
  /** What Git itself says changes, byte for byte. */
  diff: string;
}

export interface CommitRequest {
  base: string;
  files: FileChange[];
  message: string;
  author: { name: string; email: string };
  /** Seconds since 1970: the same request gives the same commit id. */
  at: number;
}

/** A path that can be written into a commit: relative, no `.git` in any spelling, nothing a terminal or Git reads as a command. */
export function assertRepoPath(path: string): void {
  const parts = path.split("/");
  const bad = path.length === 0 || path.length > 1024 || /[\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}:]/u.test(path)
    || parts.some((part) => part === "" || part === "." || part === ".." || /^(\.git|git~\d+)[ .]*$/i.test(part));
  if (bad) throw new Error(`unsafe repository path: ${safeText(JSON.stringify(path))}`);
}

export function assertBranch(name: string): void {
  if (!isSafeBranchName(name) || name.length > 200 || name === "HEAD" || name.split("/").some((part) => part.startsWith(".") || part.endsWith(".lock"))) {
    throw new Error(`unsafe branch name: ${safeText(JSON.stringify(name))}`);
  }
}

/** Refuses a link at `path`; true when something is there. */
function plain(path: string, what: string): boolean {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return false;
  }
  if (stat.isSymbolicLink()) throw new Error(`REPOSITORY_LINK: ${what} is a link; a repository that leads out of its folder is not opened`);
  return true;
}

function walkPlain(dir: string, what: string): void {
  if (!plain(dir, what)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) plain(join(dir, entry.name), `${what}/${safeText(entry.name)}`);
    if (entry.isDirectory()) walkPlain(join(dir, entry.name), `${what}/${safeText(entry.name)}`);
  }
}

function runGit(args: string[], env: Record<string, string>, cwd: string, input?: string): Buffer {
  try {
    return execFileSync("git", args, {
      cwd,
      env: { PATH: process.env.PATH ?? "", LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", ...env },
      input: input ?? "",
      maxBuffer: MAX_TREE_BYTES,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (err: any) {
    if (err?.code === "ENOENT") throw new Error("git was not found on PATH");
    throw new Error(`git ${args[0]} failed: ${safeText(String(err?.stderr ?? err?.message ?? err).trim())}`);
  }
}

/** The person's own name and address from their own Git settings, read outside any repository. */
export function gitIdentity(): { name: string; email: string } {
  const read = (key: string): string => {
    try {
      return execFileSync("git", ["config", "--global", "--get", key], { cwd: tmpdir(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return "";
    }
  };
  const name = read("user.name");
  const email = read("user.email");
  if (!name || !email) throw new Error("git has no name and e-mail for you; set them with: git config --global user.name / user.email");
  return { name, email };
}

export class LocalRepository {
  readonly root: string;
  private readonly gitDir: string;
  private readonly temp: string;
  private readonly scratch: string;

  constructor(dir: string) {
    this.root = realpathSync(dir);
    this.gitDir = join(this.root, ".git");
    if (!plain(this.gitDir, ".git")) throw new Error(`not a Git repository (no .git folder): ${safeText(this.root)}`);
    if (!lstatSync(this.gitDir).isDirectory()) throw new Error("REPOSITORY_LINK: .git points to another folder (a linked worktree or a submodule); use the main folder of the repository");
    if (plain(join(this.gitDir, "commondir"), ".git/commondir")) throw new Error("REPOSITORY_LINK: this repository keeps its data in another folder");
    if (existsSync(join(this.gitDir, "reftable"))) throw new Error("this repository stores branches as reftable, which is not supported");
    for (const name of ["HEAD", "packed-refs"]) plain(join(this.gitDir, name), `.git/${name}`);
    for (const name of ["objects", "refs"]) walkPlain(join(this.gitDir, name), `.git/${name}`);
    for (const name of ["alternates", "http-alternates"]) {
      if (existsSync(join(this.gitDir, "objects/info", name))) throw new Error("REPOSITORY_LINK: this repository borrows objects from another folder");
    }
    this.temp = mkdtempSync(join(tmpdir(), "layouthero-git-"));
    this.scratch = join(this.temp, "repo.git");
    // --template= : no hooks or settings from the computer's Git template either.
    runGit(["init", "--quiet", "--bare", "--object-format=sha1", "--template=", this.scratch], {}, this.temp);
  }

  close(): void {
    rmSync(this.temp, { recursive: true, force: true });
  }

  /** `store`: write new objects into the repository. Otherwise they stay in the temporary folder. */
  private git(args: string[], options: { store?: boolean; input?: string; env?: Record<string, string> } = {}): Buffer {
    const objects = join(this.gitDir, "objects");
    const own = join(this.scratch, "objects");
    return runGit(["--no-pager", "--no-replace-objects", "--literal-pathspecs", ...args], {
      GIT_DIR: this.scratch,
      GIT_OBJECT_DIRECTORY: options.store ? objects : own,
      ...(options.store ? {} : { GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects) }),
      ...options.env,
    }, this.temp, options.input);
  }

  private packedRefs(): Map<string, string> {
    const file = join(this.gitDir, "packed-refs");
    const refs = new Map<string, string>();
    if (!existsSync(file)) return refs;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const match = /^([0-9a-f]{40}) (\S+)$/.exec(line);
      if (match) refs.set(match[2]!, match[1]!);
    }
    return refs;
  }

  /** The commit a local branch points to now, or null. */
  branch(name: string): string | null {
    assertBranch(name);
    const ref = `refs/heads/${name}`;
    const loose = join(this.gitDir, ref);
    if (plain(loose, `.git/${ref}`) && lstatSync(loose).isFile()) {
      const value = readFileSync(loose, "utf8").trim();
      if (!SHA.test(value)) throw new Error(`branch ${name} does not point to a commit`);
      return value;
    }
    return this.packedRefs().get(ref) ?? null;
  }

  currentBranch(): string {
    const match = /^ref: refs\/heads\/(.+)$/.exec(readFileSync(join(this.gitDir, "HEAD"), "utf8").trim());
    if (!match) throw new Error("the repository is not on a branch; name one with --base");
    assertBranch(match[1]!);
    return match[1]!;
  }

  /** The files of one commit. Links and submodules are left out, so nothing outside the commit is read. */
  at(ref: string, commit: string): RepositoryReadAccess {
    const files = new Map<string, string>();
    for (const line of this.git(["ls-tree", "-r", "-z", "--full-tree", commit]).toString("utf8").split("\0")) {
      const match = /^(100644|100755) blob ([0-9a-f]{40})\t([\s\S]+)$/.exec(line);
      if (match) files.set(match[3]!, match[2]!);
    }
    const contents = new Map<string, string | null>();
    return {
      getRef: () => ref,
      getCommit: () => commit,
      listFiles: () => [...files.keys()].filter((path) => !path.split("/").includes("node_modules")),
      readFile: (path) => {
        const blob = files.get(path);
        if (!blob) return null;
        if (!contents.has(path)) {
          const bytes = Number(this.git(["cat-file", "-s", blob]).toString().trim()) > MAX_FILE_BYTES ? null : this.git(["cat-file", "blob", blob]);
          let text: string | null = null;
          try {
            text = bytes && new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
          } catch {
            // Not text: treated as unreadable, never changed.
          }
          contents.set(path, text);
        }
        return contents.get(path)!;
      },
    };
  }

  private build(request: CommitRequest, store: boolean): string {
    const index = { GIT_INDEX_FILE: join(this.temp, "index") };
    rmSync(index.GIT_INDEX_FILE, { force: true });
    const tree = new Map<string, string>();
    for (const line of this.git(["ls-tree", "-r", "-t", "-z", "--full-tree", request.base]).toString("utf8").split("\0")) {
      const match = /^(\d+) \w+ [0-9a-f]{40}\t([\s\S]+)$/.exec(line);
      if (match) tree.set(match[2]!, match[1]!);
    }
    const seen = new Set<string>();
    this.git(["read-tree", request.base], { env: index });
    for (const file of request.files) {
      assertRepoPath(file.path);
      if (seen.has(file.path)) throw new Error(`the change names ${file.path} twice`);
      seen.add(file.path);
      if (Buffer.byteLength(file.content) > MAX_FILE_BYTES) throw new Error(`${file.path} is larger than ${MAX_FILE_BYTES} bytes`);
      const mode = tree.get(file.path);
      if (mode !== undefined && !mode.startsWith("100")) throw new Error(`${file.path} is a link, a folder or a submodule in the repository and is not replaced`);
      for (let parent = dirname(file.path); parent !== "."; parent = dirname(parent)) {
        const parentMode = tree.get(parent);
        if (parentMode !== undefined && parentMode !== "040000") throw new Error(`${parent} is not a folder in the repository`);
      }
      const blob = this.git(["hash-object", "-w", "--stdin", "--no-filters"], { store, input: file.content }).toString().trim();
      this.git(["update-index", "--add", "--cacheinfo", `${mode ?? "100644"},${blob},${file.path}`], { store, env: index });
    }
    const written = this.git(["write-tree"], { store, env: index }).toString().trim();
    const { name, email } = request.author;
    if (/[<>\n\0]/.test(name + email)) throw new Error("the author name or e-mail has a character Git does not allow");
    const date = `${request.at} +0000`;
    return this.git(["commit-tree", written, "-p", request.base], {
      store,
      input: request.message,
      env: { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_COMMITTER_DATE: date },
    }).toString().trim();
  }

  /** Builds the commit in the temporary folder. Nothing is written to the repository. */
  prepare(request: CommitRequest): PreparedCommit {
    const commit = this.build(request, false);
    const diff = this.git(["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--text", "--full-index", request.base, commit]).toString("utf8");
    if (diff === "") throw new Error("the change is the same as what the repository already has");
    return { commit, diff };
  }

  /** Writes the prepared commit and a new branch for it. An existing branch is never moved. */
  createBranch(name: string, prepared: PreparedCommit, request: CommitRequest): void {
    this.assertNewBranch(name);
    const commit = this.build(request, true);
    if (commit !== prepared.commit) throw new Error("the written commit differs from the one that was shown; no branch was made");
    const file = join(this.gitDir, "refs/heads", name);
    mkdirSync(dirname(file), { recursive: true });
    // Git's own protocol for a loose branch: hold <branch>.lock, then publish. link() fails if the branch exists.
    const lock = `${file}.lock`;
    closeSync(openSync(lock, "wx"));
    try {
      writeFileSync(lock, `${commit}\n`);
      if (this.packedRefs().has(`refs/heads/${name}`)) throw new Error(`branch ${name} already exists`);
      linkSync(lock, file);
    } catch (err: any) {
      throw err?.code === "EEXIST" ? new Error(`branch ${name} already exists`) : err;
    } finally {
      rmSync(lock, { force: true });
    }
  }

  assertNewBranch(name: string): void {
    assertBranch(name);
    walkPlain(join(this.gitDir, "refs"), ".git/refs");
    const parts = name.split("/");
    for (let i = 1; i < parts.length; i += 1) {
      const parent = parts.slice(0, i).join("/");
      if (this.branch(parent)) throw new Error(`branch ${parent} exists, so ${name} cannot be made`);
    }
    const packed = [...this.packedRefs().keys()];
    if (this.branch(name) || existsSync(join(this.gitDir, "refs/heads", name)) || packed.some((ref) => ref.startsWith(`refs/heads/${name}/`))) {
      throw new Error(`branch ${name} already exists; choose another name`);
    }
  }
}
