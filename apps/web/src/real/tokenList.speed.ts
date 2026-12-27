/**
 * @vitest-environment node
 *
 * V5-F05 (0.3.1): how long the page is busy when "All tokens" holds 2,000 tokens, in the built app in Chromium.
 *
 *   cd apps/web && npx vitest run --config vitest.speed.mts tokenList
 *
 * Each figure is from the act in the page to the task after the next frame: React, style, layout and paint of
 * that change. SPEED_RUNS changes the number of repeats (5).
 */
import os from "node:os";
import type { Page } from "playwright";
import { it } from "vitest";
import { parseId, type Token } from "@layouthero/core";
import { importFile, pack, startRealApp } from "../test/realApp.ts";
import { documentOf, layer } from "../test/realDoc.ts";

const RUNS = Number(process.env.SPEED_RUNS ?? 5);
const TOKENS = Number(process.env.SPEED_TOKENS ?? 2000);
const COLLECTIONS = ["brand", "product", "marketing", "motion"];

function tokens(): Token[] {
  return Array.from({ length: TOKENS }, (_, index) => {
    const name = `${["surface", "text", "border", "space"][index % 4]}/${["primary", "secondary", "quiet"][index % 3]}/step ${String(index + 1).padStart(4, "0")}`;
    const number = index % 4 === 3;
    return {
      id: parseId(`t${index}`), name, alias: null, collection: parseId(COLLECTIONS[index % 4]!),
      kind: { kind: number ? "number" : "color" },
      value: number ? index : { r: (index * 7) % 256, g: 180, b: 250 - (index % 200), a: 255 },
    } as Token;
  });
}

/** Runs `act` in the page and says how long the page was busy with it. */
async function timed(page: Page, act: string): Promise<number> {
  return page.evaluate(async (body) => {
    const started = performance.now();
    new Function(body)();
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    return performance.now() - started;
  }, act);
}

const SET = (selector: string, value: string, event: string) => `
  const field = document.querySelector(${JSON.stringify(selector)});
  const proto = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(field, ${JSON.stringify(value)});
  field.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true }));`;
const PRESS = (text: string) => `[...document.querySelectorAll("button")].find((button) => button.textContent.trim() === ${JSON.stringify(text)} && button.offsetParent).click();`;

it("measures All tokens", async () => {
  const app = await startRealApp("chromium");
  try {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const document = documentOf("Many", [[layer("frame", "Screen", [0, 0, 400, 260])]], [], tokens());
    document.token_collections = COLLECTIONS.map((id) => ({ id: parseId(id), name: id }));
    Object.assign(document.manifest, { required_features: ["tokens.library.1"] });
    await importFile(page, app.base, await pack(document));
    await page.getByRole("tab", { name: "Library", exact: true }).click();
    const section = '[data-testid="library-section"]';
    await page.getByTestId("library-section").selectOption({ label: "Components" });
    const rows = () => page.locator(".lh-library-token-item").count();
    const results: Record<string, number[]> = {};
    const note = (name: string, value: number) => (results[name] ??= []).push(value);
    for (let run = 0; run < RUNS; run += 1) {
      note("open the list", await timed(page, SET(section, "values", "change")));
      note("one letter in the search", await timed(page, SET('input[type="search"]', "e", "input")));
      note("clear the search", await timed(page, SET('input[type="search"]', "", "input")));
      note("start choosing", await timed(page, PRESS("Select")));
      note("one tick", await timed(page, `document.querySelector(".lh-token-check input").click();`));
      note("end choosing", await timed(page, PRESS("Done")));
      if (run === 0) process.stdout.write(`rows in the page: ${await rows()} of ${TOKENS}\n`);
      await timed(page, SET(section, "components", "change"));
    }
    const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
    process.stdout.write(`${TOKENS} tokens, ${RUNS} runs, ${os.cpus()[0]!.model}, load ${os.loadavg()[0]!.toFixed(1)}\n`);
    for (const [name, values] of Object.entries(results)) {
      process.stdout.write(`${name}: median ${sorted(values)[Math.floor(values.length / 2)]!.toFixed(0)} ms, longest ${sorted(values).at(-1)!.toFixed(0)} ms\n`);
    }
  } finally {
    await app.close();
  }
}, 600_000);
