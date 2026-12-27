// `layouthero icons search|insert|swap`. The data of the sets is read from the repository into the bundle,
// and only when a command asks for icons.
import { DocumentStore, createOwnerActor, lucideSet, phosphorSet, type IconSet, type Operation } from "@layouthero/core";
import { DocumentFile } from "./documentFile";

let loaded: Promise<IconSet[]> | null = null;

export function loadIconSets(): Promise<IconSet[]> {
  loaded ??= (async () => {
    const [lucide, index, thin, light, regular, bold, fill] = await Promise.all([
      import("../../core/data/icons/lucide.json"),
      import("../../core/data/icons/phosphor.json"),
      import("../../core/data/icons/phosphor-thin.json"),
      import("../../core/data/icons/phosphor-light.json"),
      import("../../core/data/icons/phosphor-regular.json"),
      import("../../core/data/icons/phosphor-bold.json"),
      import("../../core/data/icons/phosphor-fill.json"),
    ]);
    return [
      lucideSet(lucide.default),
      phosphorSet(index.default, { thin: thin.default, light: light.default, regular: regular.default, bold: bold.default, fill: fill.default }),
    ];
  })();
  return loaded;
}

/** Every value of a repeated flag. */
const all = (args: string[], name: string): string[] => args.flatMap((arg, index) => (arg === name && args[index + 1] !== undefined ? [args[index + 1]!] : []));
const one = (args: string[], name: string): string | undefined => all(args, name)[0];
const number = (args: string[], name: string): number | undefined => {
  const value = one(args, name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${name} needs a number, got "${value}"`);
  return parsed;
};

/** One batch, saved only when all of it works. */
async function change(path: string, operations: (document: ReturnType<DocumentStore["getDocument"]>) => Operation[]): Promise<number> {
  const file = new DocumentFile(path);
  const store = new DocumentStore({ document: await file.load(), defaultActor: createOwnerActor("owner-1") });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: operations(store.getDocument()) });
  if (!result.ok) throw new Error(result.error.message);
  file.save(store.getDocument());
  return store.getRevision();
}

export const ICON_USAGE =
  "  icons search <words> [--set lucide|phosphor] [--limit <n>]\n" +
  "                          Search the built-in icon sets (English words)\n" +
  "  icons insert <file> --icon <set:name> [--weight <w>] [--size <px>] [--x <px>] [--y <px>] [--color #rrggbb]\n" +
  "               [--page <id>] [--parent <layer id>]\n" +
  "  icons swap <file> --icon <set:name> --layer <id> [--layer <id>]... [--weight <w>] [--label <text>]\n" +
  "                          --label gives the icon the name a screen reader hears; insert takes it too\n" +
  "                          Both write the file, or nothing when one layer cannot take the change\n";

export async function cmdIcons(args: string[]): Promise<number> {
  const [action, target, ...rest] = args;
  try {
    const { iconResults, insertIconOperations, namedDrawing, parseIconColor, swapIconOperations } = await import("@layouthero/mcp");
    if (action === "search" && target !== undefined) {
      const words = [target, ...rest].filter((word, index, list) => !word.startsWith("--") && !list[index - 1]?.startsWith("--"));
      const options = [target, ...rest];
      console.log(JSON.stringify(iconResults(await loadIconSets(), words.join(" "), one(options, "--set"), number(options, "--limit")), null, 2));
      return 0;
    }
    const icon = one(rest, "--icon");
    if ((action !== "insert" && action !== "swap") || !target || target.startsWith("--") || !icon) {
      console.error(`Error: usage\n${ICON_USAGE}`);
      return 1;
    }
    const drawing = namedDrawing(await loadIconSets(), icon, one(rest, "--weight"), one(rest, "--label"));
    let layers = all(rest, "--layer");
    const revision = await change(target, (document) => {
      if (action === "swap") return swapIconOperations(drawing, layers);
      const color = one(rest, "--color");
      const made = insertIconOperations(document, drawing, {
        x: number(rest, "--x"), y: number(rest, "--y"), size: number(rest, "--size"),
        ...(color !== undefined ? { color: parseIconColor(color) } : {}),
        page_id: one(rest, "--page"), parent_id: one(rest, "--parent"),
      });
      layers = [made.id];
      return made.operations;
    });
    console.log(JSON.stringify({ icon, layers, revision }, null, 2));
    return 0;
  } catch (error) {
    console.error(`Error: ${(error as Error).message}`);
    return 1;
  }
}
