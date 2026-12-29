// V5-F14: how `picture`, `export-all` and `export-assets` write into a folder or a new file.
import { existsSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** A folder on the way to a file that is a link would take the file out of the chosen folder. */
export function safeFolder(root: string, path: string): string {
  const parts = path.split("/");
  let at = root;
  for (const part of parts.slice(0, -1)) {
    at = join(at, part);
    if (!existsSync(at)) mkdirSync(at);
    if (!lstatSync(at).isDirectory()) throw new Error(`${at} is not a folder of its own; nothing is written through it`);
  }
  return join(at, parts.at(-1)!);
}

/** Writes a file in one step, and never over a file that is there. A folder that is missing is made, as for the other exports. */
export function writeNew(file: string, bytes: Uint8Array): void {
  const taken = (): void => {
    if (existsSync(file)) throw new Error(`${file} already exists; choose another name`);
  };
  taken();
  mkdirSync(dirname(file), { recursive: true });
  const next = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(next, bytes, { flag: "wx" });
    taken();
    renameSync(next, file);
  } finally {
    rmSync(next, { force: true });
  }
}
