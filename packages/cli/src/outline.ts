// `layouthero outline|flatten`: outline a stroke, or flatten layers, in a
// design file. The engine computes the geometry; the commands only apply
// the plan it returns, in one batch, and say what went.
import { DocumentStore, createOwnerActor, type Operation } from "@layouthero/core";
import { DocumentFile } from "./documentFile";
import { engineBytes } from "./index";

export const OUTLINE_USAGE =
  "  outline <file> --layer <id> [--engine <wasm>] [--dry-run]\n" +
  "  flatten <file> --layer <id> --layer <id>... [--engine <wasm>] [--dry-run]\n";

async function withEngine<T>(explicit: string | undefined, use: (host: { outlineStroke: (d: unknown, id: string) => unknown; flatten: (d: unknown, ids: string[]) => unknown }) => T): Promise<T> {
  const bytes = await engineBytes(explicit);
  if (!bytes) throw new Error("the engine is needed: set LAYOUTHERO_ENGINE_WASM=<lh_adapter.wasm>, or pass --engine");
  const { instantiateRustWasmHost } = await import("@layouthero/renderer");
  const host = await instantiateRustWasmHost(bytes);
  try {
    return use(host as never);
  } finally {
    host.dispose();
  }
}

function layers(args: string[]): { layers: string[]; engine: string | undefined; dryRun: boolean } {
  const out: string[] = [];
  let engine: string | undefined;
  let dryRun = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith("--")) throw new Error(`usage\n${OUTLINE_USAGE}`);
    const flag = arg.slice(2);
    if (flag === "dry-run") {
      dryRun = true;
      continue;
    }
    const value = args[++i];
    if (value === undefined || value.startsWith("--")) throw new Error(`usage\n${OUTLINE_USAGE}`);
    if (flag === "layer") out.push(value);
    else if (flag === "engine") engine = value;
    else throw new Error(`unknown option --${flag}`);
  }
  return { layers: out, engine, dryRun };
}

export const cmdOutline = (args: string[]) => cmdOutlineOrFlatten("outline", args);
export const cmdFlatten = (args: string[]) => cmdOutlineOrFlatten("flatten", args);

export async function cmdOutlineOrFlatten(action: "outline" | "flatten", args: string[]): Promise<number> {
  const [target, ...rest] = args;
  try {
    if (!target || target.startsWith("--")) throw new Error(`usage\n${OUTLINE_USAGE}`);
    const { layers: ids, engine, dryRun } = layers(rest);
    if (ids.length === 0 || (action === "outline" && ids.length !== 1)) throw new Error(`usage\n${OUTLINE_USAGE}`);
    const file = new DocumentFile(target);
    const store = new DocumentStore({ document: await file.load(), defaultActor: createOwnerActor("owner-1") });
    const plan = await withEngine(engine, (host) =>
      (action === "outline" ? host.outlineStroke(store.getDocument(), ids[0]!) : host.flatten(store.getDocument(), ids)) as {
        ok: boolean;
        operations?: Operation[];
        losses?: { kind: string; name: string; what: string }[];
        code?: string;
        error?: string;
      },
    );
    if (!plan.ok) throw new Error(plan.error ?? `${action} refused: ${plan.code ?? "unknown"}`);
    if (dryRun) {
      console.log(JSON.stringify({ dry_run: true, layers: ids, operations: plan.operations ?? [], losses: plan.losses ?? [] }, null, 2));
      return 0;
    }
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations ?? [] });
    if (!result.ok) throw new Error(result.error.message);
    file.save(store.getDocument());
    console.log(JSON.stringify({ layers: ids, losses: plan.losses ?? [], revision: store.getRevision() }, null, 2));
    return 0;
  } catch (error) {
    console.error(`Error: ${(error as Error).message}`);
    return 1;
  }
}
