// @vitest-environment jsdom
// A private frame is not offered as the social picture, and one chosen before it became private says why.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseId } from "@layouthero/core";
import { startPicture } from "../export/exportRunner.ts";
import { setLocale } from "../i18n/index.ts";
import { PageSettingsDialog } from "./PageSettingsDialog.tsx";
import { harness, shelf, walk } from "./harness.test.util.tsx";

vi.mock("../export/exportRunner.ts", () => ({
  startPicture: vi.fn(() => ({ promise: Promise.resolve({ ok: false, message: "no engine here" }), cancel: () => undefined })),
}));

beforeEach(() => {
  setLocale("en");
  vi.mocked(startPicture).mockClear();
});
afterEach(cleanup);

function open() {
  const h = harness(walk());
  const onClose = vi.fn();
  render(<h.Live>{(doc) => <PageSettingsDialog pageId="page-2" document={doc} assets={shelf()} onApply={h.onApply} onClose={onClose} onOpenSiteSettings={vi.fn()} />}</h.Live>);
  return { ...h, onClose };
}
const picture = () => screen.getByRole("combobox", { name: "Social picture" }) as HTMLSelectElement;
const offered = () => within(picture()).getAllByRole("option").filter((option) => !(option as HTMLOptionElement).disabled).map((option) => option.textContent);
const shown = () => picture().selectedOptions[0]!.textContent;
const choose = (h: ReturnType<typeof open>, id: string) => act(() => h.outside({ kind: "SetPageWeb", id: parseId("page-2"), patch: { image: { node_id: parseId(id) } } }));
const becomesPrivate = (h: ReturnType<typeof open>, id: string) => act(() => h.outside({ kind: "UpdateNode", id: parseId(id), patch: { semantic_role: "private" } }));

describe("private frames", () => {
  it("are not offered, nor is a frame inside one", () => {
    open();
    expect(offered()).toEqual(["No picture", "Cover", "Card"]);
  });

  it("say why a picture chosen before will not be written, and are not drawn", async () => {
    const h = open();
    choose(h, "Card");
    await waitFor(() => expect(startPicture).toHaveBeenCalled());
    vi.mocked(startPicture).mockClear();
    becomesPrivate(h, "Cover");
    expect(screen.getByText("This frame is private, so the website will have no social picture. Choose another one.")).toBeInTheDocument();
    expect(shown()).toBe("Card (private)");
    expect(offered()).toEqual(["No picture"]);
    await new Promise((done) => setTimeout(done, 0));
    expect(startPicture).not.toHaveBeenCalled();
    // The other fields are still saved, and the choice stays as it was.
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "About" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
    expect(h.operations().at(-1)).toEqual({ kind: "SetPageWeb", id: parseId("page-2"), patch: { title: "About" } });
  });

  it("say when the chosen frame is gone", () => {
    const h = open();
    choose(h, "Card");
    act(() => h.outside({ kind: "DeleteNode", id: parseId("Card") }));
    expect(screen.getByText("The chosen frame is no longer in the document, so the website will have no social picture.")).toBeInTheDocument();
    expect(shown()).toBe("A frame that is gone");
  });

  it("show a frame of another page that was chosen from outside by its name", () => {
    const h = open();
    choose(h, "Start");
    expect(shown()).toBe("Start");
    expect(screen.queryByText(/will have no social picture/)).toBeNull();
  });
});
