// @vitest-environment jsdom
// One save is one step of undo; what came from outside meanwhile is not written over by an old draft.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseId } from "@layouthero/core";
import { labelForOperations } from "../editor/history.ts";
import { setLocale } from "../i18n/index.ts";
import { PageSettingsDialog } from "./PageSettingsDialog.tsx";
import { SiteSettingsDialog } from "./SiteSettingsDialog.tsx";
import { harness, shelf, walk } from "./harness.test.util.tsx";

vi.mock("../export/exportRunner.ts", () => ({
  startPicture: () => ({ promise: Promise.resolve({ ok: false, message: "no engine here" }), cancel: () => undefined }),
}));

const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (sign) => sign.charCodeAt(0));

beforeEach(() => setLocale("en"));
afterEach(cleanup);

function openPage() {
  const h = harness(walk());
  const onClose = vi.fn();
  render(<h.Live>{(doc) => <PageSettingsDialog pageId="page-2" document={doc} assets={shelf()} onApply={h.onApply} onClose={onClose} onOpenSiteSettings={vi.fn()} />}</h.Live>);
  return { ...h, onClose };
}
function openSite() {
  const h = harness(walk());
  const onClose = vi.fn();
  render(<h.Live>{(doc) => <SiteSettingsDialog open document={doc} assets={shelf()} onApply={h.onApply} onClose={onClose} />}</h.Live>);
  return { ...h, onClose };
}
const web = (h: { store: ReturnType<typeof harness>["store"] }) => h.store.getDocument().manifest.pages[1]!.web;
const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLInputElement;
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
const page2 = parseId("page-2");

describe("one save", () => {
  it("of the page is one step of undo", async () => {
    const h = openPage();
    type("Title", "Who we are");
    type("Description", "Two people");
    fireEvent.click(screen.getByRole("checkbox", { name: "Hide from search engines" }));
    save();
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
    expect(web(h)).toEqual({ title: "Who we are", description: "Two people", hidden: true });
    expect(h.store.undo({ expected_revision: h.store.getRevision() }).ok).toBe(true);
    expect(web(h)).toBeUndefined();
  });

  it("of the site, with the file names it writes, is one step of undo", async () => {
    const h = openSite();
    type("Address", "https://example.com");
    fireEvent.click(screen.getByRole("checkbox", { name: "Hide the whole site" }));
    save();
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
    expect(web(h)).toEqual({ path: "about-us" });
    h.store.undo({ expected_revision: h.store.getRevision() });
    expect(h.store.getDocument().manifest.site).toBeUndefined();
    expect(web(h)).toBeUndefined();
  });

  it("is named in the history", () => {
    expect(labelForOperations([{ kind: "SetPageWeb", id: page2, patch: {} }])).toBe("Page settings");
    expect(labelForOperations([{ kind: "SetSite", patch: {} }])).toBe("Site settings");
    setLocale("pl");
    expect(labelForOperations([{ kind: "SetPageWeb", id: page2, patch: {} }])).toBe("Ustawienia strony");
    expect(labelForOperations([{ kind: "SetSite", patch: {} }])).toBe("Ustawienia witryny");
  });
});

describe("a change from outside while the window is open", () => {
  it("replaces the draft of that field only, and saving does not take it back", async () => {
    const h = openPage();
    type("Title", "mine");
    type("Description", "my words");
    act(() => h.outside({ kind: "SetPageWeb", id: page2, patch: { title: "theirs" } }));
    expect(field("Title").value).toBe("theirs");
    expect(field("Description").value).toBe("my words");
    save();
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
    expect(web(h)).toEqual({ title: "theirs", description: "my words" });
  });

  it("an undo from outside brings its value into the field", () => {
    const h = openSite();
    act(() => h.outside({ kind: "SetSite", patch: { url: "https://one.example" } }));
    type("Address", "https://draft.example");
    act(() => {
      h.store.undo({ expected_revision: h.store.getRevision() });
      h.refresh();
    });
    expect(field("Address").value).toBe("");
  });

  it("closes the window of a page that is gone", () => {
    const h = openPage();
    act(() => h.outside({ kind: "DeletePage", id: page2 }));
    expect(h.onClose).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a window closed while its file is being stored", () => {
  // The shelf that answers only when told to: a slow disk.
  function slow() {
    const kept = shelf();
    let answer: () => void = () => undefined;
    const told = new Promise<void>((done) => { answer = done; });
    return { answer, assets: { ...kept, save: async (draft: Parameters<typeof kept.save>[0]) => { await told; return kept.save(draft); } } };
  }
  const png = () => new File([PNG], "icon.png", { type: "image/png" });

  it("changes nothing in the page", async () => {
    const h = harness(walk());
    const { answer, assets } = slow();
    const view = render(<h.Live>{(doc) => <PageSettingsDialog pageId="page-2" document={doc} assets={assets} onApply={h.onApply} onClose={vi.fn()} onOpenSiteSettings={vi.fn()} />}</h.Live>);
    fireEvent.change(view.baseElement.querySelector("input[type=file]")!, { target: { files: [png()] } });
    await screen.findByRole("option", { name: /icon\.png/ });
    save();
    view.unmount();
    await act(async () => { answer(); await new Promise((done) => setTimeout(done, 20)); });
    expect(h.batches).toEqual([]);
  });

  it("changes nothing in the site", async () => {
    const h = harness(walk());
    const { answer, assets } = slow();
    const view = render(<h.Live>{(doc) => <SiteSettingsDialog open document={doc} assets={assets} onApply={h.onApply} onClose={vi.fn()} />}</h.Live>);
    fireEvent.change(view.baseElement.querySelector("input[type=file]")!, { target: { files: [png()] } });
    await screen.findByRole("button", { name: "Remove icon" });
    save();
    view.unmount();
    await act(async () => { answer(); await new Promise((done) => setTimeout(done, 20)); });
    expect(h.batches).toEqual([]);
  });
});
