import * as React from "react";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { Drawer } from "../components/Drawer.tsx";
import { Shell } from "../components/Shell.tsx";
import { LayerTree } from "../canvas/LayerTree.tsx";
import { InspectorPanel } from "../canvas/InspectorPanel.tsx";
import { StorageStatusLine } from "../editor/StorageStatusLine.tsx";
import { StorageError, type ProjectSessionState } from "../storage/index.ts";
import { lengthenMessage } from "./format.ts";
import {
  resetLocaleCacheForTests,
  setLayoutStress,
  translate,
} from "./index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const cssPath = path.resolve(here, "../index.css");
const canvasCssPath = path.resolve(here, "../canvas/canvas.css");
const evidenceDir = path.resolve(here, "../../../../docs/production-plan/evidence/GO04");

function loadChromium(): typeof import("playwright").chromium {
  const require = createRequire(path.resolve(here, "../../../package.json"));
  const playwright = require("playwright") as typeof import("playwright");
  return playwright.chromium;
}

const quotaState = {
  status: "error",
  dirty: true,
  lastError: new StorageError("QUOTA_EXCEEDED", "full"),
} as ProjectSessionState;

function shellMarkup(stress: boolean): { html: string; layerName: string; quota: string } {
  resetLocaleCacheForTests();
  localStorage.clear();
  setLayoutStress(stress);
  const document = instantiateStarterKit("kit-saas", "GO04");
  const page = document.manifest.pages[0]!;
  const layerName = page.nodes[0]!.name;
  const quota = translate("pl", "messages.storage.quota");
  const body = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/p/demo/design/overview"]}>
      <Shell
        project={{ id: "demo", name: document.manifest.title, branch: "main" }}
        theme="light"
        onThemeToggle={() => {}}
        onOpenHelp={() => {}}
      >
        <StorageStatusLine state={quotaState} />
      </Shell>
      <Drawer isOpen title="Layers" onClose={() => {}}>
        <LayerTree
          document={document}
          pageId={page.id.value}
          selection={[]}
          onSelectionChange={() => {}}
        />
      </Drawer>
      <InspectorPanel
        document={document}
        pageId={page.id.value}
        selection={[page.nodes.find((node) => node.kind === "rect" || node.kind === "frame")!.id.value]}
        onCommand={() => ({ ok: true, value: {} as never })}
        onSelectionChange={() => {}}
      />
    </MemoryRouter>,
  );
  const dir = stress ? "rtl" : "ltr";
  const html = `<!doctype html><html lang="pl" dir="${dir}"><head><meta charset="utf-8"><link rel="stylesheet" href="${pathToFileURL(cssPath).href}"><link rel="stylesheet" href="${pathToFileURL(canvasCssPath).href}"></head><body>${body}</body></html>`;
  return { html, layerName, quota };
}

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("GO04 long interface and pseudo-RTL", () => {
  it("lengthens the data-loss message without cutting it, and keeps project geometry LTR", () => {
    const base = translate("pl", "messages.storage.quota");
    setLayoutStress(true);
    render(<StorageStatusLine state={quotaState} />);
    const alert = screen.getByRole("alert");
    const shown = alert.textContent ?? "";
    expect(shown.startsWith(base)).toBe(true);
    expect(shown).toBe(lengthenMessage(base));
    expect(shown.length).toBe(base.length + Math.ceil(base.length * 0.4));
    expect(shown.slice(0, base.length)).toBe(base);
    expect(alert).toHaveClass("lh-data-loss");
    expect(alert).toHaveAttribute("data-loss", "true");
    expect(document.documentElement.dir).toBe("rtl");

    const documentModel = instantiateStarterKit("kit-saas", "GO04 geometry");
    const page = documentModel.manifest.pages[0]!;
    const node = page.nodes.find((item) => item.kind === "rect" || item.kind === "frame")!;
    const before = node.geometry.x;
    render(
      <InspectorPanel
        document={documentModel}
        pageId={page.id.value}
        selection={[node.id.value]}
        onCommand={() => ({ ok: true, value: {} as never })}
        onSelectionChange={() => {}}
      />,
    );
    const geometry = document.querySelector("[data-project-geometry='true']");
    expect(geometry).toHaveAttribute("dir", "ltr");
    expect(node.geometry.x).toBe(before);
    expect(node.name).toBe(page.nodes.find((item) => item.id.value === node.id.value)!.name);
  });

  it("reaches stage actions and layer names at 320 and 768 without covering focus", async () => {
    const chromium = loadChromium();
    const browser = await chromium.launch({ headless: true });
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "go04-"));
    const shots = process.env.LH_GO04_EVIDENCE === "1" ? evidenceDir : work;
    if (process.env.LH_GO04_EVIDENCE === "1") fs.mkdirSync(shots, { recursive: true });
    try {
      for (const stress of [false, true]) {
        const { html, quota } = shellMarkup(stress);
        const label = stress ? "pseudo-rtl" : "pl";
        for (const width of [320, 768]) {
          const page = await browser.newPage({ viewport: { width, height: 700 } });
          const file = path.join(work, `${label}-${width}.html`);
          fs.writeFileSync(file, html);
          await page.goto(pathToFileURL(file).href, { waitUntil: "load" });
          const stage = page.locator("[data-stage='plan']");
          const deliver = page.locator("[data-stage='deliver']");
          const layer = page.locator(".lh-layer-name").first();
          const loss = page.locator("[data-loss='true']");
          await stage.scrollIntoViewIfNeeded();
          await assertReachable(page, stage);
          await assertReachable(page, deliver);
          await layer.scrollIntoViewIfNeeded();
          await assertReachable(page, layer);
          expect(await layer.innerText()).toBe(await layer.getAttribute("data-layer-name"));
          await loss.scrollIntoViewIfNeeded();
          const lossInfo = await loss.evaluate((node) => {
            const style = getComputedStyle(node);
            return {
              text: node.textContent ?? "",
              textOverflow: style.textOverflow,
              overflowY: style.overflowY,
              lineClamp: style.getPropertyValue("-webkit-line-clamp"),
              clipped: node.scrollHeight > node.clientHeight + 2 && style.overflowY !== "visible",
            };
          });
          expect(lossInfo.text.startsWith(quota)).toBe(true);
          expect(lossInfo.textOverflow).not.toBe("ellipsis");
          expect(lossInfo.overflowY).not.toBe("hidden");
          expect(lossInfo.lineClamp === "" || lossInfo.lineClamp === "none" || lossInfo.lineClamp === "unset").toBe(true);
          expect(lossInfo.clipped).toBe(false);
          const planBox = await stage.boundingBox();
          const deliverBox = await deliver.boundingBox();
          expect(planBox).not.toBeNull();
          expect(deliverBox).not.toBeNull();
          if (stress) expect(planBox!.x).toBeGreaterThan(deliverBox!.x);
          else expect(planBox!.x).toBeLessThan(deliverBox!.x);
          const geometryDir = await page.locator("[data-project-geometry='true']").first().evaluate((node) => getComputedStyle(node).direction);
          expect(geometryDir).toBe("ltr");
          const navDir = await page.locator("[data-nav-direction]").evaluate((node) => node.getAttribute("data-nav-direction"));
          expect(navDir).toBe(stress ? "rtl" : "ltr");
          await page.screenshot({ path: path.join(shots, `${label}-${width}.png`), fullPage: true });
          await page.close();
        }
      }
    } finally {
      await browser.close();
      resetLocaleCacheForTests();
    }
  }, 120_000);
});

async function assertReachable(
  page: import("playwright").Page,
  locator: import("playwright").Locator,
): Promise<void> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const left = Math.max(0, box!.x);
  const top = Math.max(0, box!.y);
  const right = Math.min(viewport!.width, box!.x + box!.width);
  const bottom = Math.min(viewport!.height, box!.y + box!.height);
  expect(right - left).toBeGreaterThan(8);
  expect(bottom - top).toBeGreaterThan(8);
  const x = left + (right - left) / 2;
  const y = top + Math.min(10, (bottom - top) / 2);
  await locator.focus();
  const hit = await locator.evaluate((target, point) => {
    const element = document.elementFromPoint(point.x, point.y);
    if (!element) return "missing";
    return target === element || target.contains(element) || element.contains(target)
      ? "ok"
      : `${element.tagName}.${element.className}`;
  }, { x, y });
  expect(hit).toBe("ok");
}
