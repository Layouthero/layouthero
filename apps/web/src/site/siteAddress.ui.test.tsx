// @vitest-environment jsdom
// An address fixes the file names: the window says so, and whatever moves a file afterwards names the old and the new one.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { snapshotView, type Document } from "@layouthero/core";
import { DeletePagesDialog } from "../editor/PageDialogs.tsx";
import { PageBar } from "../editor/PageBar.tsx";
import { setLocale } from "../i18n/index.ts";
import { PageSettingsDialog } from "./PageSettingsDialog.tsx";
import { SiteSettingsDialog } from "./SiteSettingsDialog.tsx";
import { harness, shelf, walk } from "./harness.test.util.tsx";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

/** A site with an address: the command has written `index` and `about-us`. */
function published(): Document {
  const h = harness(walk());
  h.outside({ kind: "SetSite", patch: { url: "https://example.com" } });
  return snapshotView(h.store.getSnapshot());
}

const sentence = /writes the current file name of every page/;

function bar(document: Document, activePageId: string) {
  const h = harness(document);
  render(<h.Live>{(doc) => <PageBar document={doc} activePageId={activePageId} canEdit onSelectPage={vi.fn()} onApply={h.onApply} />}</h.Live>);
  const names = () => h.store.getDocument().manifest.pages.map((page) => `${page.name}:${page.web?.path ?? "-"}`);
  const menu = (item: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Page actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(`^${item}`) }));
  };
  return { ...h, names, menu };
}

const moved = (window_: HTMLElement) => within(window_).getAllByRole("listitem").map((item) => item.textContent);

describe("the address of a site and the names of its files", () => {
  it("says before saving that the file names are written down", async () => {
    const h = harness(walk());
    render(<h.Live>{(doc) => <SiteSettingsDialog open document={doc} assets={shelf()} onApply={h.onApply} onClose={vi.fn()} />}</h.Live>);
    expect(screen.queryByText(sentence)).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Address" }), { target: { value: "https://example.com" } });
    expect(screen.getByText(sentence)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.store.getDocument().manifest.pages.map((page) => page.web?.path)).toEqual(["index", "about-us"]));
    // Once written, another address moves nothing.
    expect(screen.queryByText(sentence)).toBeNull();
  });

  it("names both files before another page becomes the home page", () => {
    const h = bar(published(), "page-2");
    h.menu("Set as home page");
    const window_ = screen.getByRole("dialog", { name: "Change the home page?" });
    expect(moved(window_)).toEqual(["about-us.html → index.html", "index.html → start.html"]);
    expect(h.batches).toEqual([]);
    fireEvent.click(within(window_).getByRole("button", { name: "Cancel" }));
    expect(h.names()).toEqual(["Start:index", "About us:about-us"]);
    h.menu("Set as home page");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Change home page" }));
    expect(h.names()).toEqual(["About us:index", "Start:start"]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks the same when the home page is moved down", () => {
    const h = bar(published(), "page-1");
    h.menu("Move page down");
    expect(moved(screen.getByRole("dialog", { name: "Change the home page?" }))).toEqual(["about-us.html → index.html", "index.html → start.html"]);
    expect(h.batches).toEqual([]);
  });

  it("names the file that moves when the home page is deleted, from the menu and from the window of pages", () => {
    const h = bar(published(), "page-1");
    h.menu("Delete page");
    const window_ = screen.getByRole("dialog", { name: "Delete the home page?" });
    expect(moved(window_)).toEqual(["about-us.html → index.html"]);
    expect(h.batches).toEqual([]);
    fireEvent.click(within(window_).getByRole("button", { name: "Delete page" }));
    expect(h.names()).toEqual(["About us:index"]);
    cleanup();
    render(<DeletePagesDialog open={["page-1"]} document={published()} activePageId="page-1" onApply={vi.fn()} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(within(screen.getByRole("dialog")).getByText("about-us.html → index.html")).toBeInTheDocument();
  });

  it("asks nothing where no file has a name yet", () => {
    const h = bar(walk(), "page-2");
    h.menu("Set as home page");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.batches).toHaveLength(1);
  });

  it("names the old and the new file when the address name of a page changes", () => {
    const h = harness(published());
    render(<h.Live>{(doc) => <PageSettingsDialog pageId="page-2" document={doc} assets={shelf()} onApply={h.onApply} onClose={vi.fn()} onOpenSiteSettings={vi.fn()} />}</h.Live>);
    expect(screen.queryByText(/stop working/)).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Address name" }), { target: { value: "team" } });
    expect(screen.getByText("The file moves from about-us.html to team.html. Links to the old name stop working.")).toBeInTheDocument();
    // A name that will be refused, by its form or because another file has it, moves nothing.
    for (const typed of ["our team", "about.html", "Sitemap", "index"]) {
      fireEvent.change(screen.getByRole("textbox", { name: "Address name" }), { target: { value: typed } });
      expect(screen.queryByText(/stop working/), typed).toBeNull();
    }
  });
});
