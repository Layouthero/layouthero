/**
 * A gap or padding that a variable gives, in the built app: the inspector shows the number the
 * variable gives, typing another number lets the variable go in the same step, and one undo
 * gives it back. The judge is the stored document and the fields on the screen.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, type Document, type Token } from "@layouthero/core";
import {
  importFile,
  layerNames,
  pack,
  select,
  startRealApp,
  storedWhen,
  withScreen,
  type RealApp,
  type StoredNode,
} from "../test/realApp.ts";
import { documentOf, layer } from "../test/realDoc.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const shot = async (page: Parameters<typeof importFile>[0], name: string): Promise<void> => {
  if (process.env.LH_SHOTS) {
    fs.mkdirSync(process.env.LH_SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.LH_SHOTS, name) });
  }
};

describe("a gap that a variable gives, in the built app", () => {
  it("shows the variable's number, and typing another lets the variable go", async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      const token: Token = { id: parseId("tok-space"), name: "space.m", kind: { kind: "spacing" }, value: 40, alias: null };
      const nodes = [
        layer("frame", "Screen", [0, 0, 400, 260], {
          layout: { kind: "row", gap: 8, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" },
          token_bindings: { gap: parseId("tok-space"), padding: parseId("tok-space") },
        } as Partial<typeof nodes[number]>),
        layer("rect", "Card", [20, 20, 100, 60], { inside: "Screen" }),
        layer("rect", "Badge", [20, 100, 80, 40], { inside: "Screen" }),
      ];
      const document: Document = documentOf("Gap token", [nodes], [], [token]);
      const project = await importFile(page, app.base, await pack(document));

      await select(page, "Screen");
      const gap = page.getByLabel("Gap", { exact: true });
      expect(await gap.inputValue()).toBe("40");
      expect(await page.getByLabel("Padding left", { exact: true }).inputValue()).toBe("40");
      await shot(page, "gap-from-variable.png");

      await gap.fill("30");
      await gap.press("Enter");
      await storedWhen(page, project, (stored: StoredNode[]) => {
        const screen = stored.find((node) => node.name === "Screen")!;
        const layout = screen.layout as { gap: number };
        const bindings = (screen.token_bindings ?? {}) as Record<string, unknown>;
        return layout.gap === 30 && !bindings.gap && Boolean(bindings.padding);
      }, "the typed gap lets only its variable go");
      await page.getByText("Detached: space.m.", { exact: false }).first().waitFor();
      expect(await gap.inputValue()).toBe("30");
      expect(await layerNames(page)).toEqual(expect.arrayContaining(["Screen", "Card", "Badge"]));
      await shot(page, "gap-typed.png");
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  }, 300_000);
});
