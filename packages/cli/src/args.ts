// Arguments and folders a person names on the command line of the code tools.
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

export function one(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`${name} needs a value`);
  return value;
}

export const many = (args: string[], name: string): string[] => args.flatMap((arg, index) => (arg === name ? [args[index + 1] ?? ""] : []));

export function need(args: string[], name: string): string {
  const value = one(args, name);
  if (value === undefined) throw new Error(`${name} is required`);
  return value;
}

/** The bytes of a file inside `root`, or null when it is missing, too large, or leads out of the folder. */
export function readInside(root: string, relative: string, maxBytes: number): Buffer | null {
  if (relative.includes("\0")) return null;
  try {
    const base = realpathSync(root);
    const file = realpathSync(resolve(base, relative));
    if (!file.startsWith(base.endsWith(sep) ? base : base + sep)) return null;
    const stat = lstatSync(file);
    return stat.isFile() && stat.size <= maxBytes ? readFileSync(file) : null;
  } catch {
    return null;
  }
}

/**
 * Writes files into `root`, never outside it: a name that leads out, or passes through a link that is already
 * in the folder, is refused before anything is written. `root` itself may be a link; the person chose it.
 */
export function writeInside(root: string, files: ReadonlyArray<{ path: string; content: string | Uint8Array }>): void {
  mkdirSync(root, { recursive: true });
  const base = realpathSync(root);
  const inside = base.endsWith(sep) ? base : base + sep;
  const targets = files.map(({ path, content }) => {
    const file = resolve(base, path);
    if (path.includes("\0") || !file.startsWith(inside)) throw new Error("OUTSIDE_OUT: a file name leads out of the output folder; nothing was written");
    for (let at = file; at !== base; at = dirname(at)) {
      if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`OUTSIDE_OUT: ${basename(at)} in the output folder is a link; nothing was written`);
    }
    return { file, content };
  });
  for (const { file, content } of targets) {
    mkdirSync(dirname(file), { recursive: true });
    const next = `${file}.${process.pid}.tmp`;
    try {
      writeFileSync(next, content, { flag: "wx" });
      // A rename replaces a link put there meanwhile; a plain write would follow it.
      renameSync(next, file);
    } catch (err) {
      rmSync(next, { force: true });
      throw err;
    }
  }
}

/** Writes a new folder in one step. An existing one is never touched. */
export function writeNewFolder(target: string, files: Record<string, string | Uint8Array>): void {
  const out = resolve(target);
  if (existsSync(out)) throw new Error(`${target} already exists; choose another folder`);
  const staging = `${out}.lh-tmp-${process.pid}-${Date.now()}`;
  try {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(staging, name)), { recursive: true });
      writeFileSync(join(staging, name), content);
    }
    if (existsSync(out)) throw new Error(`${target} already exists; choose another folder`);
    renameSync(staging, out);
  } catch (err) {
    rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}
