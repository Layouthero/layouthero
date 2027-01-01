// @vitest-environment jsdom
// "Site settings": the address, the site icon and "Hide the whole site", saved by one command.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePng } from "../export/pngEncode.test.util.ts";
import { setLocale } from "../i18n/index.ts";
import { SiteSettingsDialog } from "./SiteSettingsDialog.tsx";
import { harness, shelf, walk } from "./harness.test.util.tsx";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

function open(document = walk()) {
  const h = harness(document);
  const assets = shelf();
  const onClose = vi.fn();
  render(<h.Live>{(doc) => <SiteSettingsDialog open document={doc} assets={assets} onApply={h.onApply} onClose={onClose} />}</h.Live>);
  return { ...h, assets, onClose };
}

const address = () => screen.getByRole("textbox", { name: "Address" }) as HTMLInputElement;
const hidden = () => screen.getByRole("checkbox", { name: "Hide the whole site" }) as HTMLInputElement;
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
const choose = (file: File) => fireEvent.change(screen.getByLabelText("Choose an icon…", { selector: "input" }), { target: { files: [file] } });
const png = () => new File([makePng(32, 32, 4, () => [200, 0, 0, 255]).png as BlobPart], "icon.png", { type: "image/png" });

describe("Site settings", () => {
  it("shows the icon at 16 and 32 px and saves address, icon and hiding as one command", async () => {
    const h = open();
    expect(screen.getByRole("dialog", { name: "Site settings" })).toBeInTheDocument();
    expect(address().value).toBe("");
    fireEvent.change(address(), { target: { value: "https://example.com/" } });
    choose(png());
    const previews = await screen.findAllByRole("img", { name: /Site icon at/ });
    expect(previews.map((image) => [image.getAttribute("width"), image.getAttribute("height")])).toEqual([["16", "16"], ["32", "32"]]);
    fireEvent.click(hidden());
    save();
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
    const [sha] = [...h.assets.assets.keys()];
    expect(h.batches).toHaveLength(1);
    expect(h.operations()).toEqual([{ kind: "SetSite", patch: { url: "https://example.com/", icon: { asset_ref: sha }, hidden: true } }]);
  });

  it("removes a stored icon and leaves the rest alone", async () => {
    const document = walk();
    document.manifest.site = { url: "https://example.com", icon: { asset_ref: "f".repeat(64) } };
    const h = open(document);
    fireEvent.click(screen.getByRole("button", { name: "Remove icon" }));
    save();
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
    expect(h.operations()).toEqual([{ kind: "SetSite", patch: { icon: null } }]);
  });
});
