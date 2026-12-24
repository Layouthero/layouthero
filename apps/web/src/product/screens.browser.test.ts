/**
 * @vitest-environment node
 *
 * Every real route of the production build in headless Chromium (GO02, GO04, M5-01.02):
 * - 320, 390, 768, 1024, 1280 and 1440 px, light and dark, 2x (phones 3x): no sideways page
 *   scroll, and no control covered by something else or cut off;
 * - the long-interface right-to-left mode at 320 and 768 px on the same routes;
 * - in English, no Polish word on any route.
 * Conditions of use (package 6) of every view outside the editor, with the numbers of `test/pageConditions.ts`:
 * - contrast of texts and of the edges of fields, a name for every control, no text cut or lying on another one,
 *   in Polish, in English, with long names from the person, with interface texts 40% longer in both directions;
 * - with Tab, every stop is on the screen, uncovered and marked;
 * - with a finger, every target has 44 px;
 * - Escape closes what a button opened and gives the focus back.
 * The editor (`design`) is measured by its own tests.
 * LH_SCREENS_SHOTS=<dir> keeps a small set of JPEG screenshots. LH_SCREENS_ONLY filters routes.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importDocument, serveApp } from "../test/browserApp.ts";
import { measureFocus, measurePage, type Fault } from "../test/pageConditions.ts";
import { makeDocument } from "./go14.browserFixtures.ts";

const WIDTHS = [320, 390, 768, 1024, 1280, 1440] as const;
const SHOTS = process.env.LH_SCREENS_SHOTS;
/** Kept in the repository: one phone and one desktop view in each theme, plus right-to-left. */
const KEEP = new Set(["light-320-design", "dark-390-review", "light-768-deliver", "dark-1024-plan", "light-1280-design", "dark-1440-projects", "rtl-320-plan", "rtl-768-design"]);

const ROUTES: Array<[string, (id: string) => string]> = [
  ["projects", () => "/projects"],
  ["new-project", () => "/projects/new"],
  ["plan", (id) => `/p/${id}/plan`],
  ["explore", (id) => `/p/${id}/explore`],
  ["design", (id) => `/p/${id}/design/page-1`],
  ["play", (id) => `/p/${id}/play`],
  ["review", (id) => `/p/${id}/review`],
  ["deliver", (id) => `/p/${id}/deliver`],
  ["connections", () => "/settings/connections"],
  ["preferences", () => "/settings/preferences"],
  ["starter-materials", () => "/starter-materials"],
  ["product", () => "/product"],
];

/** The views outside the editor, with the states a person brings them to. */
const VIEWS: Array<[string, (id: string) => string, ((page: Page) => Promise<void>)?]> = [
  ...ROUTES.filter(([route]) => route !== "design"),
  ["project-rows", () => "/projects?layout=rows"],
  ["trash", () => "/projects?view=trash"],
  ["plan-edit", (id) => `/p/${id}/plan`, (page) => page.getByTestId("plan-mode-edit").click()],
  ["playing", (id) => `/p/${id}/play`, async (page) => {
    const first = page.locator('[data-testid^="play-choose-"]').first();
    if (await first.count()) await first.click();
    await page.getByTestId("play-frame-img").waitFor();
  }],
  ["unknown-address", () => "/no/such/address"],
];

/** The same document with the names people really give: long ones, and one without a single space. */
function longNames(): ReturnType<typeof makeDocument> {
  const document = makeDocument();
  document.manifest.title = "Przebudowa serwisu zamówień dla klientów hurtowych i detalicznych – wersja trzecia po uwagach działu obsługi";
  for (const page of document.manifest.pages) {
    page.name = "Strona 1: katalog produktów z filtrami, porównywarką i koszykiem dla zalogowanych klientów";
    for (const node of page.nodes) node.name = node.kind === "frame" ? "Podsumowanie_zamówienia_z_kodem_rabatowym_i_dostawą_do_paczkomatu_wariant_B" : `Nagłówek sekcji z bardzo długą nazwą, której nikt jeszcze nie skrócił ${node.name}`;
  }
  return document;
}

let browser: Browser;
let app: Awaited<ReturnType<typeof serveApp>>;

beforeAll(async () => {
  app = await serveApp();
  browser = await chromium.launch({ headless: true });
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
});

interface Run {
  width: number;
  theme: "light" | "dark";
  locale?: "pl" | "en";
  stress?: boolean;
  /** With `stress`: the long texts, in the direction of the language. */
  leftToRight?: boolean;
  longNames?: boolean;
  touch?: boolean;
  routes?: typeof VIEWS;
}

/** Controls that cannot be brought into view uncovered and whole. */
async function blockedControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth + 1) problems.push(`page scrolls sideways by ${root.scrollWidth - root.clientWidth}px`);
    const controls = [...document.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, summary, [role=tab], [role=menuitem]")];
    for (const el of controls) {
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || style.opacity === "0") continue;
      if (el.closest("[hidden], [inert], [aria-hidden=true], .lh-sr-only")) continue;
      // The heading of a closed part is on the screen, whatever is inside it is not, headings of further parts included.
      const holder = el.tagName === "SUMMARY" ? el.parentElement?.parentElement : el;
      if (holder?.closest("details:not([open])")) continue;
      el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" as ScrollBehavior });
      const box = el.getBoundingClientRect();
      if (box.width <= 2 || box.height <= 2) continue;
      // The skip link is off screen until focused.
      if (el.matches(".lh-skip-link")) continue;
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("name") || el.id || el.tagName).trim().slice(0, 40);
      const label = `${el.tagName.toLowerCase()}[${name}]`;
      if (box.left < -1 || box.right > root.clientWidth + 1) {
        problems.push(`${label} is cut off at the screen edge (${Math.round(box.left)}..${Math.round(box.right)})`);
        continue;
      }
      // Text that does not fit and is hidden without a way to read it.
      if (el.tagName !== "INPUT" && el.tagName !== "SELECT" && el.tagName !== "TEXTAREA" && style.overflowX === "hidden" && el.scrollWidth > el.clientWidth + 1 && !el.title && !el.getAttribute("aria-label")) {
        problems.push(`${label} text is clipped`);
      }
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const hit = document.elementFromPoint(x, y);
      const labelled = hit?.closest("label")?.control === el;
      if (hit && !labelled && hit !== el && !el.contains(hit) && !hit.contains(el)) {
        problems.push(`${label} is covered by ${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 60)}`);
      }
    }
    return [...new Set(problems)];
  });
}

async function walk(run: Run, visit: (page: Page, route: string) => Promise<void>): Promise<void> {
  const phone = run.width <= 390;
  const context = await browser.newContext({
    viewport: { width: run.width, height: phone ? 700 : 800 },
    deviceScaleFactor: phone ? 3 : 2,
    colorScheme: run.theme,
    reducedMotion: "reduce",
    ...(run.touch ? { hasTouch: true, isMobile: true } : {}),
  });
  context.setDefaultTimeout(60_000);
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()));
  try {
    const page = await context.newPage();
    // The import helper reads the Polish file input, so the project is created before switching language.
    const id = await importDocument(page, app.base, run.longNames ? longNames() : makeDocument());
    await page.evaluate(
      ([theme, locale, stress]) => {
        localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme, density: "comfortable" }));
        localStorage.setItem("layouthero:locale-v1", locale!);
        localStorage.setItem("layouthero:layout-stress-v1", stress!);
      },
      [run.theme, run.locale ?? "pl", run.stress ? "1" : "0"],
    );
    if (run.leftToRight) {
      // The long texts come with the direction turned round; here it is turned back, whatever sets it.
      await context.addInitScript(() => {
        new MutationObserver(() => {
          for (const el of document.querySelectorAll("[dir=rtl]")) el.setAttribute("dir", "ltr");
        }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["dir"] });
      });
    }
    for (const [route, url, open] of run.routes ?? ROUTES) {
      if (process.env.LH_SCREENS_ONLY && !process.env.LH_SCREENS_ONLY.split(",").includes(route)) continue;
      await page.goto(`${app.base}${url(id)}`, { waitUntil: "networkidle" });
      await page.locator("main h1, main h2, main [role=application]").first().waitFor({ state: "attached" });
      await open?.(page);
      await visit(page, route);
      const shot = `${run.stress ? "rtl" : run.theme}-${run.width}-${route}`;
      if (SHOTS && KEEP.has(shot)) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: path.join(SHOTS, `${shot}.jpg`), type: "jpeg", quality: 45 });
      }
    }
  } finally {
    await context.close();
  }
}

describe("every route in a real browser", () => {
  for (const width of WIDTHS) {
    for (const theme of ["light", "dark"] as const) {
      it(`M5-01.02 ${width}px ${theme}: nothing is covered or cut off`, async () => {
        const problems: string[] = [];
        await walk({ width, theme }, async (page, route) => {
          // The menu of a stage shows all its parts at once: one that needs a swipe is not seen.
          const away = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".lh-subnav button")].filter((el) => { const box = el.getBoundingClientRect(); return box.width > 0 && (box.left < 0 || box.right > document.documentElement.clientWidth); }).map((el) => el.textContent));
          expect(away, route).toEqual([]);
          for (const problem of await blockedControls(page)) problems.push(`${route}: ${problem}`);
          // The same with every part of the page open. The parts of the editor are menus over the canvas.
          if (route !== "design") {
            await page.evaluate(() => { for (const part of document.querySelectorAll<HTMLDetailsElement>("main details")) part.open = true; });
            for (const problem of await blockedControls(page)) problems.push(`${route}, all open: ${problem}`);
          }
          expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
        });
        expect(problems).toEqual([]);
      }, 600_000);
    }
  }

  for (const width of [320, 768]) {
    it(`GO04 ${width}px long right-to-left interface: actions and layer names stay reachable`, async () => {
      const problems: string[] = [];
      await walk({ width, theme: "light", stress: true }, async (page, route) => {
        expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
        for (const problem of await blockedControls(page)) problems.push(`${route}: ${problem}`);
        if (route !== "design") return;
        // Layer names: open the panel where it is a drawer, then focus a row and check nothing lies on it.
        const trigger = page.locator(".lh-design-panel-controls button").first();
        if (await trigger.isVisible()) await trigger.click();
        const name = page.locator(".lh-layer-name:visible").first();
        expect(await name.innerText()).toBe(await name.getAttribute("data-layer-name"));
        const uncovered = await name.evaluate((el) => {
          el.closest<HTMLElement>("[tabindex], button")?.focus();
          el.scrollIntoView({ block: "center" });
          const box = el.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return box.left >= 0 && box.right <= document.documentElement.clientWidth && !!hit && (el.contains(hit) || hit.contains(el));
        });
        expect(uncovered).toBe(true);
      });
      expect(problems).toEqual([]);
    }, 600_000);
  }

  it("GO02 in English no route shows Polish text", async () => {
    const polish: string[] = [];
    await walk({ width: 1280, theme: "light", locale: "en" }, async (page, route) => {
      const found = await page.evaluate(() => {
        const texts = [document.title, document.body.innerText];
        for (const el of document.querySelectorAll("[aria-label], [placeholder], [title], [alt]")) {
          for (const name of ["aria-label", "placeholder", "title", "alt"]) texts.push(el.getAttribute(name) ?? "");
        }
        const words = /[^\n]*(?:[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]|\b(?:Nie|Brak|Zapisz|Wybierz|Projekt|Warstwa|Ramka|Dodaj|Zamknij|Anuluj|Otwórz|Pobierz|Zaznacz|Motyw|Kopia|oraz|lub|dla)\b)[^\n]*/g;
        return texts.flatMap((text) => text.match(words) ?? []);
      });
      // A language is always named in its own language.
      for (const line of new Set(found)) if (!/^Polski( \(pl\))?$/.test(line.trim())) polish.push(`${route}: ${line.trim().slice(0, 120)}`);
    });
    expect(polish).toEqual([]);
  }, 600_000);

  it("M5-01.03 with reduced motion an interrupted panel returns focus, and an error reads without motion or colour", async () => {
    const context = await browser.newContext({ locale: "pl-PL", viewport: { width: 390, height: 700 }, reducedMotion: "reduce", forcedColors: "active" });
    context.setDefaultTimeout(60_000);
    try {
      const page = await context.newPage();
      const id = await importDocument(page, app.base, makeDocument());
      await page.goto(`${app.base}/p/${id}/design/page-1`, { waitUntil: "networkidle" });
      for (const trigger of [page.locator(".lh-design-panel-controls button").first(), page.getByRole("button", { name: "Otwórz pomoc i skróty" })]) {
        await trigger.focus();
        await page.keyboard.press("Enter");
        const drawer = page.getByRole("dialog");
        await drawer.waitFor();
        expect(await drawer.evaluate((el) => Number.parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThan(0.001);
        // Interrupt at once, before the panel has settled.
        await page.keyboard.press("Escape");
        await drawer.waitFor({ state: "detached" });
        expect(await trigger.evaluate((el) => document.activeElement === el)).toBe(true);
      }
      await page.goto(`${app.base}/projects`, { waitUntil: "networkidle" });
      await page.getByLabel(/Plik archiwum \.lhproj/i).setInputFiles({ name: "broken.lhproj", mimeType: "application/octet-stream", buffer: Buffer.from("not an archive") });
      const alert = page.getByRole("alert").first();
      await alert.waitFor();
      // The words carry the meaning: forced colours remove ours, and nothing has to move to show it.
      expect(await alert.innerText()).toMatch(/nie |błąd|nieprawidłow|uszkodzon/i);
      expect(await alert.evaluate((el) => Number.parseFloat(getComputedStyle(el).animationDuration))).toBeLessThan(0.001);
    } finally {
      await context.close();
    }
  }, 300_000);

  /** Every view in one condition of use, closed and with all its parts open. */
  async function conditions(run: Run): Promise<string[]> {
    const problems: string[] = [];
    let texts = 0;
    let controls = 0;
    const note = (view: string, faults: Fault[]) => problems.push(...faults.map((fault) => `${view}: ${fault.kind}: ${fault.what}`));
    await walk({ ...run, routes: VIEWS }, async (page, view) => {
      if (run.stress) expect(await page.evaluate(() => document.documentElement.dir)).toBe(run.leftToRight ? "ltr" : "rtl");
      const closed = await measurePage(page, { touch: run.touch });
      texts += closed.texts;
      controls += closed.controls;
      note(view, closed.faults);
      if ((await page.locator("main details:not([open])").count()) === 0) return;
      await page.evaluate(() => { for (const part of document.querySelectorAll<HTMLDetailsElement>("main details")) part.open = true; });
      note(`${view}, all open`, (await measurePage(page, { touch: run.touch })).faults);
    });
    // A check that found nothing to look at would pass too.
    expect(texts).toBeGreaterThan(200);
    expect(controls).toBeGreaterThan(80);
    return [...new Set(problems)];
  }

  const CONDITIONS: Array<[string, Omit<Run, "width" | "theme">, ReadonlyArray<number>, ReadonlyArray<Run["theme"]>]> = [
    ["in Polish", {}, [320, 390, 768, 1024, 1440], ["light", "dark"]],
    ["in English", { locale: "en" }, [390, 1024, 1440], ["light"]],
    ["with long names", { longNames: true }, [390, 1024, 1440], ["light"]],
    ["with texts 40% longer", { stress: true, leftToRight: true }, [390, 1024, 1440], ["light"]],
    ["right to left", { stress: true }, [390, 1024, 1440], ["dark"]],
    ["with a finger", { touch: true }, [390, 1024], ["light"]],
  ];
  for (const [title, run, widths, themes] of CONDITIONS) {
    for (const width of widths) {
      for (const theme of themes) {
        it(`P6 ${title}, ${width}px ${theme}: nothing cut or overlapping, contrast, names and sizes hold`, async () => {
          expect(await conditions({ ...run, width, theme })).toEqual([]);
        }, 600_000);
      }
    }
  }

  it("P6 the measure sees each kind of fault when there is one", async () => {
    await walk({ width: 390, theme: "light", touch: true, routes: VIEWS.filter(([view]) => view === "product") }, async (page) => {
      await page.evaluate(() => {
        document.querySelector("main")!.insertAdjacentHTML("afterbegin", `
          <style>#p6-mute:focus { outline: none !important; box-shadow: none !important; }</style>
          <div style="width:80px;overflow:hidden;white-space:nowrap">A text far too long for its box</div>
          <p style="color:#999;background:#aaa">Pale words</p>
          <button style="width:20px;height:20px"></button>
          <button id="p6-mute" style="border:0;padding:20px">Mute</button>
          <div style="position:relative;height:30px"><span style="position:absolute;left:0">One text here</span><span style="position:absolute;left:10px">Other text here</span></div>
          <input style="appearance:none;border:1px solid #eee;background:#fff" aria-label="Pale field">
          <div style="width:600px;height:9px"></div>`);
      });
      const kinds = new Set((await measurePage(page, { touch: true })).faults.map((fault) => fault.kind));
      expect([...kinds].sort()).toEqual(["contrast", "cut", "edge", "name", "overlap", "sideways", "touch"]);
      expect((await measureFocus(page)).faults.map((fault) => fault.what)).toEqual(["button[Mute] shows no focus"]);
    });
  }, 120_000);

  it("P6 a phone shows one notice at a time, and the second one comes after the first is closed", async () => {
    // A browser that cannot keep the app for use without a network gets both notices.
    const context = await browser.newContext({ locale: "pl-PL", viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      await page.goto(`${app.base}/projects`, { waitUntil: "networkidle" });
      const files = page.locator(".lh-storage-notice");
      const network = page.getByTestId("offline-requirements");
      await files.waitFor();
      await network.waitFor({ state: "attached" });
      expect(await network.isVisible()).toBe(false);
      await files.locator(".lh-storage-notice-close").click();
      await network.waitFor();
      await page.setViewportSize({ width: 1440, height: 900 });
      expect(await network.isVisible()).toBe(true);
    } finally {
      await context.close();
    }
  }, 120_000);

  // Three small cards of words (twelfth assessment): one row where there is room for three, else one column.
  it("P6 Explore without a model lists the directions in one column or in one row", async () => {
    for (const width of [390, 600, 768, 1024, 1440]) {
      await walk({ width, theme: "light", routes: ROUTES.filter(([route]) => route === "explore") }, async (page) => {
        const rows = await page.locator(".lh-explore-lenses > li").evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map(({ left, top, bottom }) => ({ left: Math.round(left), top: Math.round(top), bottom: Math.round(bottom) })));
        expect(rows.length, `${width}px`).toBe(3);
        if (width < 900) {
          expect(new Set(rows.map((row) => row.left)).size, `${width}px`).toBe(1);
          rows.slice(1).forEach((row, index) => expect(row.top, `${width}px`).toBeGreaterThanOrEqual(rows[index]!.bottom));
        } else {
          expect(new Set(rows.map((row) => `${row.top}-${row.bottom}`)).size, `${width}px`).toBe(1);
          expect(new Set(rows.map((row) => row.left)).size, `${width}px`).toBe(3);
        }
      });
    }
  }, 240_000);

  for (const width of [390, 1440]) {
    it(`P6 ${width}px: every stop of Tab is on the screen, uncovered and marked`, async () => {
      const problems: string[] = [];
      await walk({ width, theme: "light", routes: VIEWS }, async (page, view) => {
        const { faults, stops } = await measureFocus(page);
        // Play has the fewest: three.
        expect(stops, view).toBeGreaterThan(2);
        problems.push(...faults.map((fault) => `${view}: ${fault.what}`));
      });
      expect(problems).toEqual([]);
    }, 600_000);

    it(`P6 ${width}px: Escape closes what a button opened, and the focus goes back to it`, async () => {
      const problems: string[] = [];
      let opened = 0;
      await walk({ width, theme: "light", routes: VIEWS }, async (page, view) => {
        const triggers = page.locator("[aria-haspopup=dialog]:visible, [aria-haspopup=menu]:visible");
        for (let i = 0; i < (await triggers.count()); i += 1) {
          const trigger = triggers.nth(i);
          if (!(await trigger.isEnabled())) continue;
          const name = (await trigger.getAttribute("aria-label")) ?? (await trigger.innerText());
          await trigger.focus();
          await page.keyboard.press("Enter");
          const layer = page.locator("[role=dialog]:visible, [role=menu]:visible").first();
          await layer.waitFor();
          opened += 1;
          for (const fault of (await measurePage(page)).faults) problems.push(`${view}, ${name}: ${fault.kind}: ${fault.what}`);
          await page.keyboard.press("Escape");
          await layer.waitFor({ state: "detached" });
          if (!(await trigger.evaluate((el) => document.activeElement === el))) problems.push(`${view}, ${name}: the focus did not come back`);
        }
      });
      expect(opened).toBeGreaterThan(10);
      expect([...new Set(problems)]).toEqual([]);
    }, 600_000);
  }
});
