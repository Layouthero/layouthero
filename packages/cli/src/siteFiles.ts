// `layouthero site-files list|read|set|delete`: manage custom site files (`site.files.1`) from the CLI.
import { readFileSync } from "node:fs";
import { DocumentStore, createOwnerActor, siteFileByteLength } from "@layouthero/core";
import { DocumentFile } from "./documentFile";

const all = (args: string[], name: string): string[] =>
  args.flatMap((arg, index) => (arg === name && args[index + 1] !== undefined ? [args[index + 1]!] : []));
const one = (args: string[], name: string): string | undefined => all(args, name)[0];

export const SITE_FILES_USAGE =
  "  site-files list <file>  List custom site files (path and UTF-8 byte size)\n" +
  "  site-files read <file> --path <path>  Read one custom site file\n" +
  "  site-files set <file> --path <path> (--text <text> | --from <source.txt>)  Add or replace a site file\n" +
  "  site-files delete <file> --path <path>  Delete a site file\n";

export async function cmdSiteFiles(args: string[]): Promise<number> {
  const [action, target, ...rest] = args;
  try {
    if (!target || target.startsWith("--")) {
      throw new Error(`usage:\n${SITE_FILES_USAGE}`);
    }
    if (action === "list") {
      const document = await new DocumentFile(target).load();
      const files = (document.manifest.site?.files ?? []).map((file) => ({
        path: file.path,
        size: siteFileByteLength(file.text),
      }));
      console.log(JSON.stringify({ revision: document.manifest.revision, files }, null, 2));
      return 0;
    }
    if (action === "read") {
      const reqPath = one(rest, "--path");
      if (!reqPath) throw new Error("site-files read requires --path <path>");
      const document = await new DocumentFile(target).load();
      const lower = reqPath.toLowerCase();
      const found = (document.manifest.site?.files ?? []).find((file) => file.path.toLowerCase() === lower);
      if (!found) throw new Error(`Site file "${reqPath}" not found`);
      console.log(JSON.stringify({ revision: document.manifest.revision, path: found.path, size: siteFileByteLength(found.text), text: found.text }, null, 2));
      return 0;
    }
    if (action === "set") {
      const reqPath = one(rest, "--path");
      if (!reqPath) throw new Error("site-files set requires --path <path>");
      const inlineText = one(rest, "--text");
      const fromFile = one(rest, "--from");
      if ((inlineText === undefined) === (fromFile === undefined)) {
        throw new Error("site-files set requires exactly one of --text <text> or --from <source.txt>");
      }
      const text = inlineText !== undefined
        ? inlineText
        : new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(fromFile!));
      const file = new DocumentFile(target);
      const store = new DocumentStore({ document: await file.load(), defaultActor: createOwnerActor("owner-1") });
      const result = store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "PutSiteFile", path: reqPath, text }],
      });
      if (!result.ok) throw new Error(result.error.message);
      file.save(store.getDocument());
      const saved = (store.getDocument().manifest.site?.files ?? []).find((entry) => entry.path.toLowerCase() === reqPath.toLowerCase())!;
      console.log(JSON.stringify({ path: saved.path, size: siteFileByteLength(saved.text), revision: store.getRevision() }, null, 2));
      return 0;
    }
    if (action === "delete") {
      const reqPath = one(rest, "--path");
      if (!reqPath) throw new Error("site-files delete requires --path <path>");
      const file = new DocumentFile(target);
      const store = new DocumentStore({ document: await file.load(), defaultActor: createOwnerActor("owner-1") });
      const result = store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "DeleteSiteFile", path: reqPath }],
      });
      if (!result.ok) throw new Error(result.error.message);
      file.save(store.getDocument());
      console.log(JSON.stringify({ path: reqPath, deleted: true, revision: store.getRevision() }, null, 2));
      return 0;
    }
    throw new Error(`unknown site-files action "${action ?? ""}"\n${SITE_FILES_USAGE}`);
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    return 1;
  }
}
