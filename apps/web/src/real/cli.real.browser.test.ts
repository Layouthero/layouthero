/**
 * @vitest-environment node
 *
 * The command line on files of the built app: a downloaded project is read, changed by an approved agent and opened
 * again, and a project made by `init` is edited in the app.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, sha256Hex } from "@layouthero/core";
import { ApprovalChannel, runApprovals } from "../../../../packages/cli/src/approvals.ts";
import { buildMcpServeServer } from "../../../../packages/cli/src/index.ts";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { draw, exportProject, importFile, nodesOf, pack, readDb, saved, startRealApp, storedProject, tempDir, until, withScreen, type RealApp } from "../test/realApp.ts";

const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../packages/cli");
const RED = encodePng(40, 40, gridRgba(40, 40, () => [220, 30, 40, 255]));

let app: RealApp;
let dir: string;
let program: string;
beforeAll(async () => {
  dir = tempDir("cli");
  program = path.join(dir, "layouthero.mjs");
  execFileSync(path.join(cli, "node_modules/.bin/rolldown"), ["-c", "rolldown.config.mjs", "--file", program], { cwd: cli, stdio: "pipe" });
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  fs.rmSync(dir, { recursive: true, force: true });
  expect(app?.outside ?? []).toEqual([]);
});

const run = (...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [program, ...args], { encoding: "utf-8" });
  return { status, stdout, stderr };
};
async function inContext(work: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
  const page = await context.newPage();
  try {
    await work(page);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

describe("the command line and the app on one file", () => {
  it("P1-B-13: a downloaded project is inspected, changed by an approved agent and opened again with its image", { timeout: 120_000 }, async () => {
    const sha = await sha256Hex(RED);
    const file = path.join(dir, "Shop.lhproj");
    await inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(documentOf("Shop", [[layer("frame", "Home", [0, 0, 400, 300], { rgb: [255, 255, 255] }), layer("image", "Photo", [20, 20, 40, 40], { inside: "Home", asset_ref: sha })]]), [RED]));
      await draw(page, "r", [500, 400], [600, 460]);
      await saved(page);
      fs.writeFileSync(file, (await exportProject(page)).bytes);
      const { document } = await storedProject(page, id);
      const seen = run("inspect", file);
      expect(seen.stderr).toBe("");
      expect(seen.status).toBe(0);
      expect(JSON.parse(seen.stdout)).toMatchObject({ title: "Shop", revision: document.manifest.revision, pageCount: 1 });
    });

    const root = path.join(dir, "private");
    const served = await buildMcpServeServer(file, new ApprovalChannel(file, root));
    try {
      const call = async (name: string, args: object) => {
        const reply = JSON.parse((await served.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })))!);
        if (reply.error) throw new Error(reply.error.message);
        return JSON.parse(reply.result.content[0].text);
      };
      const { proposal_id } = await call("propose", { operations: [{ kind: "UpdateNode", id: parseId("Photo"), patch: { name: "Changed by the agent" } }] });
      await expect(call("apply", { proposal_id, actor_id: "agent" })).rejects.toThrow(/APPROVAL/);
      await runApprovals({ action: "approve", proposalId: proposal_id, file }, { interactive: true, print: () => {}, ask: async (question) => /"(approve [0-9a-f]{6})"/.exec(question)![1]! }, root);
      await call("apply", { proposal_id, actor_id: "agent" });
    } finally {
      served.close();
    }

    await inContext(async (page) => {
      const id = await importFile(page, app.base, file);
      expect(nodesOf((await storedProject(page, id)).document).map((node) => node.name)).toEqual(expect.arrayContaining(["Home", "Changed by the agent"]));
      expect(JSON.stringify((await readDb(page)).assetBlobs)).toContain(`${RED.length}:${sha}`);
    });
  });

  it("P1-B-14: a project made by init opens in the app and can be edited", { timeout: 120_000 }, async () => {
    const made = run("init", path.join(dir, "New shop"));
    expect([made.status, made.stderr]).toEqual([0, ""]);
    const [name] = fs.readdirSync(path.join(dir, "New shop"));
    const file = path.join(dir, "New shop", name!);
    expect(run("init", path.join(dir, "New shop")).status).toBe(1);
    await inContext(async (page) => {
      const id = await importFile(page, app.base, file);
      expect((await storedProject(page, id)).document.manifest.title).toBe("New shop");
      await draw(page, "f", [200, 200], [500, 500]);
      await saved(page);
      await until(async () => nodesOf((await storedProject(page, id)).document).length, (count) => count === 1, "the first frame is stored");
    });
  });
});
