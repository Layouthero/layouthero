// `layouthero shapes insert|set`: polygons, stars, arcs, lines and arrows in a design file.
import { DocumentStore, createOwnerActor, type Operation } from "@layouthero/core";
import { DocumentFile } from "./documentFile";

export const SHAPE_USAGE =
  "  shapes insert <file> --kind <polygon|star|arc|line|arrow> [--x <px>] [--y <px>] [--width <px>] [--height <px>]\n" +
  "               [--sides <n>] [--points <n>] [--ratio <share>] [--radius <px>] [--start <deg>] [--sweep <deg>] [--inner <share>]\n" +
  "               [--to-x <px>] [--to-y <px>] [--thickness <px>] [--start-head <head>] [--end-head <head>]\n" +
  "               [--color #rrggbb] [--page <id>] [--parent <layer id>]\n" +
  "  shapes set <file> --layer <id> [--layer <id>]... [--kind, the values of the kind and the heads; --kind none removes the shape]\n" +
  "                          Heads: arrow, triangle, circle, diamond, bar or none\n";

/** Flags that take a number, and those that take a word, with the name of the value. */
const NUMBERS = ["sides", "points", "ratio", "radius", "start", "sweep", "inner", "x", "y", "width", "height", "to-x", "to-y", "thickness"];
const WORDS: Record<string, string> = { kind: "kind", "start-head": "start_head", "end-head": "end_head", color: "color", page: "page_id", parent: "parent_id", name: "name" };

function read(args: string[]): { values: Record<string, unknown>; layers: string[] } {
  const values: Record<string, unknown> = {};
  const layers: string[] = [];
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i]!.replace(/^--/, "");
    const value = args[i + 1];
    if (!args[i]!.startsWith("--") || value === undefined) throw new Error(`usage\n${SHAPE_USAGE}`);
    if (flag === "layer") layers.push(value);
    else if (WORDS[flag]) values[WORDS[flag]!] = value;
    else if (NUMBERS.includes(flag)) {
      const number = Number(value);
      if (value.trim() === "" || !Number.isFinite(number)) throw new Error(`--${flag} needs a number, got "${value}"`);
      values[flag.replace("-", "_")] = number;
    } else throw new Error(`unknown option --${flag}`);
  }
  return { values, layers };
}

export async function cmdShapes(args: string[]): Promise<number> {
  const [action, target, ...rest] = args;
  try {
    if ((action !== "insert" && action !== "set") || !target || target.startsWith("--")) throw new Error(`usage\n${SHAPE_USAGE}`);
    const { insertShapeOperations, setShapeOperations } = await import("@layouthero/mcp");
    const { values, layers } = read(rest);
    const file = new DocumentFile(target);
    const store = new DocumentStore({ document: await file.load(), defaultActor: createOwnerActor("owner-1") });
    let changed = layers;
    let operations: Operation[];
    if (action === "set") operations = setShapeOperations(store.getDocument(), layers, values);
    else {
      const made = insertShapeOperations(store.getDocument(), values);
      changed = [made.id];
      operations = made.operations;
    }
    // One batch, saved only when all of it works.
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
    file.save(store.getDocument());
    console.log(JSON.stringify({ layers: changed, revision: store.getRevision() }, null, 2));
    return 0;
  } catch (error) {
    console.error(`Error: ${(error as Error).message}`);
    return 1;
  }
}
