import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { saveLastContext } from "../lastContext.ts";
import { Header } from "./Header.tsx";

const marked = (path: string) => {
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <Header project={{ id: "review-kit", name: "Forma", branch: "main" }} theme="light" onThemeToggle={() => {}} />
    </MemoryRouter>,
  );
  const links = within(screen.getByRole("navigation", { name: /Etapy|stages/i })).getAllByRole("link");
  const names = (list: HTMLElement[]) => list.map((link) => link.getAttribute("data-stage"));
  const out = {
    current: names(links.filter((link) => link.getAttribute("aria-current") === "page")),
    shown: names(links.filter((link) => link.classList.contains("lh-stage-button--active"))),
  };
  view.unmount();
  return out;
};

describe("P2-B-11: the stage in the header follows the address", () => {
  beforeEach(() => window.localStorage.clear());

  it("Design is marked on every page of the project, whatever page is remembered", () => {
    const design = { current: ["design"], shown: ["design"] };
    expect(marked("/p/review-kit/design/page-2")).toEqual(design);
    saveLastContext("review-kit", { stage: "design", pageId: "page-1" });
    expect(marked("/p/review-kit/design/page-2")).toEqual(design);
    expect(marked("/p/review-kit/design/page-1")).toEqual(design);
    expect(marked("/p/review-kit/design/overview")).toEqual(design);
  });

  it("one stage is marked at a time, and a project id is not a stage", () => {
    for (const stage of ["plan", "explore", "review", "deliver"]) {
      expect(marked(`/p/review-kit/${stage}`)).toEqual({ current: [stage], shown: [stage] });
    }
    expect(marked("/p/review-kit/play")).toEqual({ current: [], shown: [] });
  });
});

it("the gear opens the settings and is called as in the menu", () => {
  render(<MemoryRouter><Header project={{ name: "", branch: "main" }} theme="light" onThemeToggle={() => {}} /></MemoryRouter>);
  expect(screen.getByRole("link", { name: "Ustawienia" }).getAttribute("href")).toBe("/settings/preferences");
});

it("the language is chosen in the header outside a project; inside one the bar belongs to the work", () => {
  const show = (path: string) => {
    const view = render(<MemoryRouter initialEntries={[path]}><Header project={{ id: "review-kit", name: "Kit", branch: "main" }} theme="light" onThemeToggle={() => {}} /></MemoryRouter>);
    const count = screen.queryAllByTestId("locale-switch").length;
    view.unmount();
    return count;
  };
  expect(show("/projects")).toBe(1);
  expect(show("/settings/connections")).toBe(1);
  // The same header as on the pages beside it (sixth assessment), though the choice is a row of that page too.
  expect(show("/settings/preferences")).toBe(1);
  for (const stage of ["plan", "explore", "design/page-1", "review", "deliver"]) expect(show(`/p/review-kit/${stage}`), stage).toBe(0);
});
