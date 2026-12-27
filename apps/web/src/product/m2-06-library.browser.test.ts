/**
 * @vitest-environment node
 *
 * M2-06.02 on the production build, keyboard only: add a variant axis to a shared component, have a
 * faulty update (the same axis again) refused without touching the document, then return to the
 * instance. M2-06.01's geometry, image and ID regressions are in kits/starterKits.regression.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { requireInCi, startBuiltApp, type BuiltApp } from "../test/builtApp.ts";
import { importKit } from "../test/kitProject.ts";

let app: BuiltApp | null = null;
let browser: Browser | null = null;

beforeAll(async () => {
  try {
    browser = await chromium.launch();
    app = await startBuiltApp();
  } catch (error) {
    requireInCi(error instanceof Error ? error.message.split("\n")[0]! : String(error));
  }
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
});

interface Stored {
  revision: number;
  axes: string[];
}

/** The durable document: revision and the variant axes of the kit's button component. */
function stored(page: Page): Promise<Stored> {
  return page.evaluate(
    () =>
      new Promise<Stored>((resolve, reject) => {
        const request = indexedDB.open("layouthero-checkpoints");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const all = request.result.transaction(["projects"], "readonly").objectStore("projects").getAll();
          all.onsuccess = () => {
            const record = all.result[0] as { documentRevision: number; documentJson: string };
            request.result.close();
            const document = JSON.parse(record.documentJson) as { components: { variant_axes?: { name: string }[] }[] };
            resolve({ revision: record.documentRevision, axes: (document.components[0]!.variant_axes ?? []).map((axis) => axis.name) });
          };
        };
      }),
  );
}

async function press(target: Locator, key: string): Promise<void> {
  await target.focus();
  await target.press(key);
}

async function retype(target: Locator, text: string): Promise<void> {
  await target.focus();
  await target.press("ControlOrMeta+a");
  await target.pressSequentially(text);
}

async function selectInstance(page: Page): Promise<Locator> {
  const tree = page.getByRole("tree").first();
  await tree.focus();
  await page.keyboard.press("End");
  for (let step = 0; step < 40; step += 1) {
    const active = await tree.evaluate((element) => {
      const id = element.getAttribute("aria-activedescendant");
      return id ? (document.getElementById(id)?.getAttribute("aria-label") ?? "") : "";
    });
    if (active.startsWith("Export Report CTA")) break;
    await page.keyboard.press("ArrowUp");
  }
  await page.keyboard.press("Enter");
  const inspector = page.getByTestId("instance-inspector");
  await inspector.getByTestId("instance-source-info").waitFor();
  return inspector;
}

describe("M2-06.02 component library by keyboard and after a refused update", () => {
  it("adds a variant axis, refuses the faulty one and returns to the instance", async (ctx) => {
    if (!app || !browser) return ctx.skip();
    const context = await browser.newContext({ locale: "pl-PL", viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await importKit(page, app.url, "kit-saas", "M2-06 library");
    await page.goto(`${app.url}/p/${new URL(page.url()).pathname.split("/")[2]}`);
    await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();

    await press(page.getByRole("tab", { name: "Biblioteka", exact: true }), "Enter");
    const library = page.getByTestId("library-panel");
    // The list of the sections takes the choice from the keyboard as well.
    await library.getByTestId("library-section").focus();
    await library.getByTestId("library-section").selectOption("components");
    await press(library.getByTestId("component-library-list").getByRole("button", { name: /SaaSButton/ }).first(), "Enter");
    const details = page.getByTestId("library-aside");
    await details.getByTestId("component-matrix").waitFor();
    await press(details.locator("summary", { hasText: "Zarządzaj komponentem" }), "Enter");
    await press(details.locator("summary", { hasText: "Osie wariantów" }), "Enter");
    const editor = page.getByTestId("component-variants-editor");
    const addAxis = editor.getByRole("button", { name: "Dodaj oś wariantów" });
    const before = await stored(page);
    expect(before.axes).toEqual(["tone"]);

    await retype(editor.getByLabel("Nowa oś"), "state");
    await retype(editor.getByLabel("Wartości (po przecinku)"), "default, disabled");
    await retype(editor.getByLabel("Domyślna"), "default");
    await press(addAxis, "Enter");
    await expect.poll(async () => (await stored(page)).axes).toEqual(["tone", "state"]);
    const added = await stored(page);

    await retype(editor.getByLabel("Nowa oś"), "state");
    await retype(editor.getByLabel("Wartości (po przecinku)"), "x");
    await press(addAxis, "Enter");
    await details.getByRole("alert").filter({ hasText: /state/ }).first().waitFor();
    await page.getByText("Zapisano lokalnie", { exact: true }).waitFor();
    expect(await stored(page)).toEqual(added);

    await press(page.getByRole("tab", { name: "Warstwy", exact: true }), "Enter");
    const inspector = await selectInstance(page);
    expect(await inspector.getByTestId("instance-source-info").textContent()).toContain("SaaSButton");
    expect(await inspector.getByLabel("tone").inputValue()).toBe("primary");
    expect(pageErrors).toEqual([]);
    await context.close();
  }, 180_000);
});
