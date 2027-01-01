// @vitest-environment jsdom
// "Page settings": title, description, address name, social picture and "Hide from search engines", saved by one command.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseId } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { PageSettingsDialog } from "./PageSettingsDialog.tsx";
import { harness, shelf, walk } from "./harness.test.util.tsx";

vi.mock("../export/exportRunner.ts", () => ({
  startPicture: () => ({ promise: Promise.resolve({ ok: false, message: "no engine here" }), cancel: () => undefined }),
}));

beforeEach(() => setLocale("en"));
afterEach(cleanup);

function open(document = walk(), pageId = "page-2") {
  const h = harness(document);
  const assets = shelf();
  const onClose = vi.fn();
  const onOpenSiteSettings = vi.fn();
  render(
    <h.Live>
      {(doc) => <PageSettingsDialog pageId={pageId} document={doc} assets={assets} onApply={h.onApply} onClose={onClose} onOpenSiteSettings={onOpenSiteSettings} />}
    </h.Live>,
  );
  return { ...h, assets, onClose, onOpenSiteSettings };
}

const dialog = () => screen.getByRole("dialog", { name: "Page settings" });
const title = () => screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement;
const description = () => screen.getByRole("textbox", { name: "Description" }) as HTMLTextAreaElement;
const pathName = () => screen.getByRole("textbox", { name: "Address name" }) as HTMLInputElement;
const picture = () => screen.getByRole("combobox", { name: "Social picture" }) as HTMLSelectElement;
const hidden = () => screen.getByRole("checkbox", { name: "Hide from search engines" }) as HTMLInputElement;
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

describe("Page settings", () => {
  it("shows the title used today, counts the description and offers the frames of this page", () => {
    open();
    expect(dialog()).toBeInTheDocument();
    expect(title().value).toBe("");
    expect(title().placeholder).toBe("About us – Walk");
    expect(pathName().placeholder).toBe("about-us");
    expect(within(dialog()).getByText("0 / 320")).toBeInTheDocument();
    type(description(), "Żółć 👍");
    expect(within(dialog()).getByText("6 / 320")).toBeInTheDocument();
    const offered = within(picture()).getAllByRole("option").map((option) => option.textContent);
    expect(offered).toContain("Cover");
    expect(offered).toContain("Card");
    expect(offered).not.toContain("Start");
    expect(offered).not.toContain("Box");
  });

  it("points the hint under the title at the title grayed in the field, not at one above it", () => {
    open();
    expect(within(dialog()).getByText("Shown on the browser tab and in search results. Left empty, the gray title in the field is used.")).toBeInTheDocument();
  });

  it("saves what changed, and only that, as one command", async () => {
    const h = open();
    type(title(), "Who we are");
    type(description(), "Two people\nand a dog");
    type(pathName(), "team");
    fireEvent.change(picture(), { target: { value: "frame:Cover" } });
    fireEvent.click(hidden());
    save();
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
    expect(h.batches).toHaveLength(1);
    expect(h.operations()).toEqual([
      { kind: "SetPageWeb", id: parseId("page-2"), patch: { title: "Who we are", description: "Two people and a dog", path: "team", image: { node_id: parseId("Cover") }, hidden: true } },
    ]);
  });

  it("writes nothing when nothing changed", async () => {
    const h = open();
    save();
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
    expect(h.batches).toEqual([]);
  });

  it("the home page keeps the name index", () => {
    open(walk(), "page-1");
    expect(title().placeholder).toBe("Start – Walk");
    expect(pathName().value).toBe("index");
    expect(pathName()).toHaveAttribute("readonly");
  });

  it("speaks Polish", () => {
    setLocale("pl");
    open();
    const window_ = screen.getByRole("dialog", { name: "Ustawienia strony" });
    for (const name of ["Tytuł", "Opis", "Nazwa w adresie"]) expect(within(window_).getByRole("textbox", { name })).toBeInTheDocument();
    expect(within(window_).getByRole("combobox", { name: "Obraz do udostępniania" })).toBeInTheDocument();
    expect(within(window_).getByRole("checkbox", { name: "Ukryj przed wyszukiwarkami" })).toBeInTheDocument();
  });
});
