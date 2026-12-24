// GO09 — starter materials: links, features that do not work yet, the way of GO08, words for a designer.

import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { KEYMAP_ENTRIES, formatShortcut, stripBindingHint } from "../editor/commands";
import { START_SHORTCUTS } from "../editor/helpShortcuts";
import { setLocale } from "../i18n/index.ts";
import { en } from "../i18n/en.ts";
import { pl } from "../i18n/pl.ts";
import { StarterMaterials } from "../routes/StarterMaterials";
import { STARTER_MATERIAL_DOCS, STARTER_MATERIALS_VERSION, deferredLabels, validateStarterMaterialLinks } from "./starterMaterials/catalog";
import { findWorkspaceAction } from "./workspaceFeatureMap";

const open = () =>
  render(
    <MemoryRouter>
      <StarterMaterials />
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  setLocale("pl");
});

describe("GO09 starter materials", () => {
  it("validates in-app links (acceptance)", () => {
    expect(validateStarterMaterialLinks()).toEqual([]);
    expect(STARTER_MATERIAL_DOCS.length).toBeGreaterThanOrEqual(4);
  });

  it("says by name what does not work yet, only while the feature map says so (negative test)", () => {
    const guide = STARTER_MATERIAL_DOCS.find((d) => d.id === "przewodnik")!;
    expect(guide.deferredFeatures).toContain("deliver-publish-hosted");
    for (const id of STARTER_MATERIAL_DOCS.flatMap((doc) => doc.deferredFeatures)) expect(findWorkspaceAction(id)?.rollout).toBe("planned");
    open();
    expect(screen.getByTestId("deferred-przewodnik")).toHaveTextContent("Jeszcze nie działa: publikacja strony w internecie.");
    expect(deferredLabels({ ...guide, deferredFeatures: ["deliver-generate-export"] })).toEqual([]);
  });

  it("published page renders every document and working internal links", () => {
    open();
    expect(screen.getByTestId("starter-materials-page")).toBeInTheDocument();
    for (const doc of STARTER_MATERIAL_DOCS) {
      expect(screen.getByTestId(`starter-material-${doc.id}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId("starter-link-przewodnik-0--projects").getAttribute("href")).toBe("/projects");
  });

  it("the guide follows the way of GO08 with the names of the real buttons", () => {
    const guide = STARTER_MATERIAL_DOCS.find((d) => d.id === "przewodnik")!;
    for (const name of [pl["projects.create"], pl["review.audit.run"], pl["deliver.downloadShort"], pl["starter.kit.forma.name"]]) expect(guide.bodyMarkdown).toContain(`**${name}**`);
  });

  it.each([["pl", pl], ["en", en]] as const)("%s: files are saved and loaded with the words that stand on the buttons", (locale, texts) => {
    setLocale(locale);
    const named = (id: string) => [...STARTER_MATERIAL_DOCS.find((d) => d.id === id)!.bodyMarkdown.matchAll(/\*\*([^*]+)\*\*/g)].map((match) => match[1]!);
    for (const name of [texts["design.exportText"], texts["deliver.package.project.title"], texts["projects.import"], texts["projects.importArchive"], texts["projects.exportRecovery"], texts["projects.restoreCopy"], texts["viewError.download"]]) {
      expect(named("ratowanie-pliku")).toContain(name);
    }
    for (const name of [texts["design.exportText"], texts["projects.import"], texts["projects.importArchive"]]) expect(named("migracje")).toContain(name);
    expect([...named("ratowanie-pliku"), ...named("migracje")]).not.toContain(texts["design.export"]);
  });

  it.each([["pl", pl], ["en", en]] as const)("%s: the first shortcuts are every tool of the editor, under the name the tool has there", (_locale, texts) => {
    const tools = START_SHORTCUTS.slice(0, 8).map((item) => [item.shortcut, texts[item.label].replace(/ \(.*$/, "")]);
    expect(tools).toEqual((["select", "frame", "rect", "ellipse", "line", "text", "hand", "pen"] as const).map((id) => [KEYMAP_ENTRIES.find((entry) => entry.id === id)!.defaultShortcut, stripBindingHint(texts[`command.${id}`])]));
    const words = new Set(Object.values(texts).flatMap((text) => text.match(/skróty klawi\w+|keyboard shortcuts|hotkeys/gi) ?? []).map((text) => text.toLowerCase()));
    expect([...words]).toHaveLength(1);
  });

  it("lists the shortcuts for a start with the keys of this computer, and says where the whole list is", () => {
    open();
    const rows = within(screen.getByTestId("starter-material-skroty")).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual(START_SHORTCUTS.map((item) => `${pl[item.label]}${formatShortcut(item.shortcut)}`));
    expect(rows).toHaveLength(10);
    expect(screen.getByTestId("starter-material-skroty")).toHaveTextContent("Całą listę ma Pomoc (?)");
    // The way back is an action of the page, not one of the parts of its contents.
    expect(within(screen.getByRole("navigation", { name: pl["materials.toc"] })).queryByText(pl["materials.back"])).toBeNull();
    expect(screen.getByRole("link", { name: pl["materials.back"] })).toHaveClass("lh-button");
  });

  it.each(["pl", "en"] as const)("%s: no addresses, ids, commands or versions for a person who designs (P2-B-06)", (locale) => {
    setLocale(locale);
    open();
    const page = screen.getByTestId("starter-materials-page");
    const details = page.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain(STARTER_MATERIALS_VERSION);
    details.remove();
    expect(page.textContent).not.toMatch(/\/(projects|settings|starter-materials|p)\b|kit-|pnpm|AGENTS|alpha|\bRS\b|\bMod\+|JSON|\*\*|`|^#/m);
  });
});
