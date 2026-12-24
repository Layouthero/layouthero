// What the checks of the seventh assessment share on top of the sixth: a page with a computer and a phone frame, and an Explore run of a stub model.
import { parseId } from "@layouthero/core";
import type { BrowserContextOptions, Page } from "playwright";
import { startStub } from "../test/aiStubServer.ts";
import { importDocument } from "../test/browserApp.ts";
import type { Look, useApp } from "./assessment6.shared.ts";
import { makeDocument, makeNode } from "./go14.browserFixtures.ts";

const paint = (tone: number) => ({ kind: "solid", r: tone, g: tone, b: tone, a: 255 }) as const;

/** A computer frame and the phone frame of the same page, with `rows` layers in the first one. */
export function pair(rows = 0): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  const page = document.manifest.pages[0]!;
  Object.assign(page.nodes[0]!, { name: "Landing / Desktop", paint: paint(255) });
  Object.assign(page.nodes[0]!.geometry, { x: 0, y: 0, width: 1200, height: 800 });
  page.nodes.push(makeNode({ id: parseId("phone"), kind: "frame", name: "Landing / Mobile", geometry: { x: 1300, y: 0, width: 390, height: 800, rotation: 0 }, paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 } }));
  page.ordered_root_ids.push(parseId("phone"));
  for (let i = 0; i < rows; i += 1) {
    const row = makeNode({ id: parseId(`row-${i}`), kind: "rect", name: `Karta ${i + 1}`, geometry: { x: 40 + (i % 6) * 180, y: 300 + Math.floor(i / 6) * 120, width: 160 - i, height: 100, rotation: 0 }, paint: paint(200) });
    row.parent_id = parseId("frame-1");
    page.nodes[0]!.children.push(row.id);
    page.nodes.push(row);
  }
  return document;
}

/** The form of Explore over `document`; the model answers with another tone of the first frame, and in "many" also of six layers in it. */
export async function explored({ on, base }: ReturnType<typeof useApp>, options: BrowserContextOptions, look: Look, visit: (page: Page) => Promise<void>, many = false, source = pair(many ? 6 : 0)): Promise<void> {
  const stub = await startStub({
    propose: ({ prompt }) => {
      const n = Number(/(?:Wariant|Variant) (\d)/.exec(prompt)?.[1] ?? 2);
      const tone = 250 - n * 10;
      const ids = ["frame-1", ...(many ? Array.from({ length: 6 }, (_, i) => `row-${i}`) : [])];
      return { proposal_id: `p${n}`, summary: n === 1 ? "A lighter background with more air, and calmer distances between the cards of the page" : `Wariant ${n}`, operations: ids.map((id) => ({ kind: "UpdateNode", id: parseId(id), patch: { paint: paint(tone) } })) };
    },
  });
  try {
    await on(options, { ...look, preferences: { ...look.preferences, aiProfiles: { profiles: [{ id: "stub", name: "Stub", endpoint: stub.profile.endpoint, model: "stub-model" }], activeId: "stub" } } }, async (page) => {
      const project = await importDocument(page, base(), source);
      await page.goto(`${base()}/p/${project}/explore`);
      await page.getByTestId("explore-sent-line").waitFor();
      await visit(page);
    });
  } finally {
    await stub.close();
  }
}

/** Runs the form and waits for all pictures. */
export async function directions(page: Page, count = 3): Promise<void> {
  await page.locator(".lh-explore-brief").fill("Trzy kierunki");
  if (count !== 3) await page.locator(".lh-explore-ask-side select").nth(1).selectOption(String(count));
  await page.getByTestId("explore-generate").click();
  await page.getByTestId("explore-results").waitFor();
  await page.waitForFunction((wanted) => document.querySelectorAll("[data-testid='explore-results'] [data-testid='explore-preview-image']").length >= wanted, count + 1);
}

/** `pale` texts that are hard to read, in a frame higher than the window; each can be repaired by the app. One layer more goes out of the frame. */
export function faulty(pale: number): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  const page = document.manifest.pages[0]!;
  page.nodes.splice(1);
  page.nodes[0]!.children = [];
  Object.assign(page.nodes[0]!.geometry, { x: 0, y: 0, width: 600, height: 1600 });
  page.nodes[0]!.paint = { kind: "solid", r: 255, g: 255, b: 255, a: 255 };
  const text = (id: string, x: number, y: number, tone: number) => {
    const node = makeNode({ id: parseId(id), kind: "text", name: id, geometry: { x, y, width: 300, height: 40, rotation: 0 }, paint: { kind: "solid", r: tone, g: tone, b: tone, a: 255 } });
    node.text = { characters: "Regulamin", font_size: 16, font_id: "inter-regular-4.0" };
    node.parent_id = parseId("frame-1");
    page.nodes.push(node);
    page.nodes[0]!.children.push(node.id);
  };
  for (let i = 0; i < pale; i += 1) text(`pale-${i}`, 20, 20 + i * 60, 170);
  text("outside", 560, 1400, 0);
  return document;
}
