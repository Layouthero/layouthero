// Asks every tool of the server for agents about a trap project (`privateTrap.fixture.ts`) and says what it told.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseId, type Document } from "@layouthero/core";
import { MARKER, TRAP_WAYS, privateTrap, type TrapPlace } from "../../core/src/privateTrap.fixture";
import { buildMcpServeServer } from "./index";

type Args = Record<string, unknown>;
const change = (id: string) => ({ kind: "UpdateNode", id: parseId(id), patch: { name: "Renamed" } });
/** What each tool is asked. An error is an answer too. Words the question itself holds are not a leak. */
export const QUESTIONS: Record<string, Args[]> = {
  read: [{}],
  inspect: [{}, { values_of: ["title", "box", "open-instance"] }],
  values: [{ page_id: "page-1", ids: ["board", "title", "box"] }, { page_id: "page-1", ids: ["open-instance"] }],
  audit: [{}],
  check_site: [{}],
  list_site_files: [{}],
  read_site_file: [{ path: "robots.txt" }],
  set_site_file: [{ path: "robots.txt", text: "User-agent: *" }],
  delete_site_file: [{ path: "robots.txt" }],
  colors: [{}],
  change_color: [{ from: "#0A141E", to: "#000000" }],
  rename_layers: [{ mode: "replace", find: "a", replace: "b" }],
  missing_fonts: [{}],
  replace_fonts: [{ replacements: [{ from: "Missing Sans", family: "Inter" }] }],
  icons: [{ action: "search", query: "arrow" }, { action: "swap", layer_id: "open-instance", icon: "arrow-right" }],
  shapes: [{ action: "insert", kind: "star", points: 5, page_id: "page-1" }, { action: "set", layer_ids: ["box"], sides: 5 }],
  outline: [{ action: "stroke", layer_id: "box" }, { action: "flatten", layer_ids: ["box"] }, { action: "flatten", layer_ids: ["box", "open-instance"] }],
  propose: [
    { operations: [change("board")] }, { operations: [change("nobody")] }, { operations: [change("open-instance")] },
    { operations: [{ kind: "UpdateNode", id: parseId("box"), patch: { element: { tag: "h1" } } }] },
    { operations: [{ kind: "DetachInstance", instance_id: parseId("open-instance") }] },
    { operations: [{ kind: "DuplicatePage", id: parseId("page-1"), new_page_id: parseId("page-2") }] },
    { operations: [{ kind: "DeletePage", id: parseId("page-1") }] },
    { operations: [{ kind: "UpdateToken", id: parseId("open-color"), patch: { name: "Renamed" } }] },
  ],
  apply: [{ proposal_id: "nothing" }],
  reject: [{ proposal_id: "nothing" }],
  undo: [{}],
  reload: [{}],
  export_picture: [{ layers: ["board"], format: "svg", svg: { text: "text" } }, { layers: ["nobody"] }, {}],
  export_all: [{ list_only: true }],
  export_assets: [{ list_only: true }],
};

export async function serve(document: Document, includeHidden = false) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-trap-"));
  fs.writeFileSync(path.join(folder, "trap.json"), JSON.stringify(document));
  folders.push(folder);
  return buildMcpServeServer(path.join(folder, "trap.json"), undefined, false, includeHidden);
}
const folders: string[] = [];
export const clean = () => { for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true }); };

export const ask = async ({ server }: Awaited<ReturnType<typeof serve>>, method: string, params: Args = {}) =>
  (await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })))!;

/** The answer with the text of its drawings in place of their bytes. */
const readable = (answer: string) => answer.replace(/"mimeType":"image\/svg\+xml","blob":"([^"]+)"/g, (_, blob: string) => Buffer.from(blob, "base64").toString("utf8"));

const DRAWN_AT: readonly TrapPlace[] = ["in sight", "private", "inside a hidden frame"];

export const cases = (places: readonly TrapPlace[]) => Object.keys(TRAP_WAYS).flatMap((way) => places.map((place) => [way, place] as const));

/** Each answer that holds something of the secret, with the question. */
export const leaks = async (way: string, place: TrapPlace, includeHidden: boolean) => {
  const agent = await serve(privateTrap(way, place), includeHidden);
  const told: string[] = [];
  for (const [name, questions] of Object.entries(QUESTIONS)) {
    // Drawing takes the longest, and which layers are left out of a picture is decided in one place for all of these.
    if (name.startsWith("export_") && !DRAWN_AT.includes(place)) continue;
    for (const args of questions) {
      const answer = readable(await ask(agent, "tools/call", { name, arguments: args }));
      const leak = answer.match(MARKER);
      if (leak) told.push(`${name} ${JSON.stringify(args).slice(0, 90)}: …${answer.slice(Math.max(0, leak.index! - 110), leak.index! + 40)}`);
    }
  }
  return told;
};
