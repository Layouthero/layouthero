// @vitest-environment jsdom
// Custom site files (`site.files.1`): the list in Site settings, the file window, refusals and undo.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SITE_FILES } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { SiteSettingsDialog } from "./SiteSettingsDialog.tsx";
import { harness, shelf, walk } from "./harness.test.util.tsx";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

function openSite(document = walk()) {
  const h = harness(document);
  const assets = shelf();
  const onClose = vi.fn();
  render(<h.Live>{(doc) => <SiteSettingsDialog open document={doc} assets={assets} onApply={h.onApply} onClose={onClose} />}</h.Live>);
  return { ...h, assets, onClose };
}

describe("Site settings: Files section", () => {
  it("shows only the hint and Add a file button when empty", () => {
    openSite();
    const section = screen.getByRole("group", { name: "Files" });
    expect(within(section).getByText("Small text files that stand beside your pages, such as llms.txt.")).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Add a file…" })).toBeEnabled();
    expect(within(section).queryByRole("list")).toBeNull();
  });

  it("lists stored files with path, UTF-8 size, and distinct Edit/Delete buttons in EN and PL", () => {
    const document = walk();
    document.manifest.site = {
      files: [
        { path: ".well-known/security.txt", text: "Contact: mailto:a@example.com\n" },
        { path: "llms.txt", text: "Cześć!" },
      ],
    };
    openSite(document);
    const section = screen.getByRole("group", { name: "Files" });
    const rows = within(section).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(".well-known/security.txt");
    expect(rows[0]).toHaveTextContent("30 B");
    expect(within(rows[0]!).getByRole("button", { name: "Edit .well-known/security.txt" })).toBeInTheDocument();
    expect(within(rows[0]!).getByRole("button", { name: "Delete .well-known/security.txt" })).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent("llms.txt");
    expect(rows[1]).toHaveTextContent("8 B");
    expect(within(rows[1]!).getByRole("button", { name: "Edit llms.txt" })).toBeInTheDocument();
    expect(within(rows[1]!).getByRole("button", { name: "Delete llms.txt" })).toBeInTheDocument();

    cleanup();
    setLocale("pl");
    openSite(document);
    const plSection = screen.getByRole("group", { name: "Pliki" });
    expect(within(plSection).getByText("Małe pliki tekstowe obok stron, na przykład llms.txt.")).toBeInTheDocument();
    expect(within(plSection).getByRole("button", { name: "Dodaj plik…" })).toBeInTheDocument();
    expect(within(plSection).getByRole("button", { name: "Edytuj llms.txt" })).toBeInTheDocument();
    expect(within(plSection).getByRole("button", { name: "Usuń llms.txt" })).toBeInTheDocument();
  });

  it("disables Add a file and explains why when 20 files are stored", () => {
    const document = walk();
    document.manifest.site = {
      files: Array.from({ length: MAX_SITE_FILES }, (_, index) => ({
        path: `file-${String(index + 1).padStart(2, "0")}.txt`,
        text: "x",
      })),
    };
    openSite(document);
    const section = screen.getByRole("group", { name: "Files" });
    const add = within(section).getByRole("button", { name: "Add a file…" });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription(/20/);
  });
});

describe("Site file dialog", () => {
  it("creates a file with live UTF-8 size, monospace textarea without spellcheck, and one PutSiteFile undo step", async () => {
    const h = openSite();
    fireEvent.click(screen.getByRole("button", { name: "Add a file…" }));
    const dialog = screen.getByRole("dialog", { name: "Site file" });
    const pathInput = within(dialog).getByRole("textbox", { name: "Path" }) as HTMLInputElement;
    const textInput = within(dialog).getByRole("textbox", { name: "Contents" }) as HTMLTextAreaElement;
    expect(pathInput.placeholder).toBe("llms.txt");
    expect(textInput.getAttribute("spellcheck")).toBe("false");
    expect(textInput.rows).toBe(14);

    fireEvent.change(pathInput, { target: { value: "llms.txt" } });
    fireEvent.change(textInput, { target: { value: "Cześć!" } });
    expect(within(dialog).getByText(/^8 B\b/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("dialog", { name: "Site file" })).toBeNull();
    expect(h.batches).toHaveLength(1);
    expect(h.operations()).toEqual([{ kind: "PutSiteFile", path: "llms.txt", text: "Cześć!" }]);
    expect(screen.getByRole("button", { name: "Edit llms.txt" })).toBeInTheDocument();
  });

  it("reads a UTF-8 file, fills path only when empty, and refuses non-UTF-8 or >256 KiB without taking anything", async () => {
    openSite();
    fireEvent.click(screen.getByRole("button", { name: "Add a file…" }));
    const dialog = screen.getByRole("dialog", { name: "Site file" });
    const fileInput = within(dialog).getByLabelText("Read from a file…", { selector: "input" });
    const pathInput = within(dialog).getByRole("textbox", { name: "Path" }) as HTMLInputElement;
    const textInput = within(dialog).getByRole("textbox", { name: "Contents" }) as HTMLTextAreaElement;

    // Invalid UTF-8 bytes are refused and change nothing.
    await act(async () => { fireEvent.change(fileInput, { target: { files: [new File([new Uint8Array([0xff, 0xfe, 0x80])], "bad.bin", { type: "application/octet-stream" })] } }); });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/UTF-8/i);
    expect(pathInput.value).toBe("");
    expect(textInput.value).toBe("");

    // Over 256 KiB is refused and changes nothing.
    await act(async () => { fireEvent.change(fileInput, { target: { files: [new File([new Uint8Array(256 * 1024 + 1).fill(0x61)], "huge.txt", { type: "text/plain" })] } }); });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/256 KB/);
    expect(pathInput.value).toBe("");
    expect(textInput.value).toBe("");

    // Valid UTF-8 fills empty path with its name.
    await act(async () => { fireEvent.change(fileInput, { target: { files: [new File(["User-agent: *\nAllow: /"], "robots.txt", { type: "text/plain" })] } }); });
    await vi.waitFor(() => expect(textInput.value).toBe("User-agent: *\nAllow: /"));
    expect(pathInput.value).toBe("robots.txt");

    // Reading another file when path is non-empty keeps the typed path.
    fireEvent.change(pathInput, { target: { value: "custom/robots.txt" } });
    await act(async () => { fireEvent.change(fileInput, { target: { files: [new File(["Allow: /docs"], "other.txt", { type: "text/plain" })] } }); });
    await vi.waitFor(() => expect(textInput.value).toBe("Allow: /docs"));
    expect(pathInput.value).toBe("custom/robots.txt");
  });

  it("edits a file and deletes the old path in the same batch when path changes, including case-only", () => {
    const document = walk();
    document.manifest.site = { files: [{ path: "llms.txt", text: "hello" }] };
    const h = openSite(document);
    fireEvent.click(screen.getByRole("button", { name: "Edit llms.txt" }));
    const dialog = screen.getByRole("dialog", { name: "Site file" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Path" }), { target: { value: "LLMS.txt" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(h.batches).toHaveLength(1);
    expect(h.operations()).toEqual([
      { kind: "DeleteSiteFile", path: "llms.txt" },
      { kind: "PutSiteFile", path: "LLMS.txt", text: "hello" },
    ]);
    expect(h.store.getDocument().manifest.site?.files).toEqual([{ path: "LLMS.txt", text: "hello" }]);
  });

  it("refuses a path that another file already has without calling onApply", () => {
    const document = walk();
    document.manifest.site = {
      files: [
        { path: "llms.txt", text: "a" },
        { path: "robots.txt", text: "b" },
      ],
    };
    const h = openSite(document);
    fireEvent.click(screen.getByRole("button", { name: "Edit llms.txt" }));
    const dialog = screen.getByRole("dialog", { name: "Site file" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Path" }), { target: { value: "ROBOTS.TXT" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("There is already a file with this path.");
    expect(h.batches).toHaveLength(0);
    expect(screen.getByRole("dialog", { name: "Site file" })).toBeInTheDocument();
  });

  it("asks Discard changes? when closing with unsaved changes and discards only on confirm", () => {
    openSite();
    fireEvent.click(screen.getByRole("button", { name: "Add a file…" }));
    const dialog = screen.getByRole("dialog", { name: "Site file" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Contents" }), { target: { value: "draft" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const discardDialog = screen.getByRole("dialog", { name: "Discard changes?" });
    fireEvent.click(within(discardDialog).getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Site file" })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Discard changes?" })).getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("dialog", { name: "Site file" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Site settings" })).toBeInTheDocument();
  });

  it("tracks outside updates via useStateOf and saves again as new when deleted outside", () => {
    const document = walk();
    document.manifest.site = { files: [{ path: "llms.txt", text: "v1" }] };
    const h = openSite(document);
    fireEvent.click(screen.getByRole("button", { name: "Edit llms.txt" }));
    const dialog = screen.getByRole("dialog", { name: "Site file" });
    const textInput = within(dialog).getByRole("textbox", { name: "Contents" }) as HTMLTextAreaElement;
    fireEvent.change(textInput, { target: { value: "mine" } });

    // Outside update replaces the field via useStateOf.
    act(() => h.outside({ kind: "PutSiteFile", path: "llms.txt", text: "theirs" }));
    expect(textInput.value).toBe("theirs");

    // Outside deletion keeps the draft, warns, and saving writes it again as new.
    act(() => h.outside({ kind: "DeleteSiteFile", path: "llms.txt" }));
    expect(textInput.value).toBe("theirs");
    expect(within(dialog).getByRole("status")).toHaveTextContent(/deleted/i);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(h.operations()).toEqual([{ kind: "PutSiteFile", path: "llms.txt", text: "theirs" }]);
    expect(h.store.getDocument().manifest.site?.files).toEqual([{ path: "llms.txt", text: "theirs" }]);
  });
});

describe("Site file dialog: information lines and refusals", () => {
  it("shows information lines for robots.txt, sitemap.xml, dot parts, and .html/.js/.svg in EN and PL", () => {
    openSite();
    fireEvent.click(screen.getByRole("button", { name: "Add a file…" }));
    const dialog = screen.getByRole("dialog", { name: "Site file" });
    const pathInput = within(dialog).getByRole("textbox", { name: "Path" });

    fireEvent.change(pathInput, { target: { value: "robots.txt" } });
    expect(within(dialog).getByText("Your own robots.txt replaces the generated one.")).toBeInTheDocument();

    fireEvent.change(pathInput, { target: { value: "sitemap.xml" } });
    expect(within(dialog).getByText("Your own sitemap.xml replaces the generated one.")).toBeInTheDocument();

    fireEvent.change(pathInput, { target: { value: ".well-known/widget.js" } });
    expect(within(dialog).getByText(/Some computers hide files and folders whose name starts with a dot/)).toBeInTheDocument();
    expect(within(dialog).getByText("This file is code that runs on your site. LayoutHero never runs it.")).toBeInTheDocument();

    fireEvent.change(pathInput, { target: { value: "badge.svg" } });
    expect(within(dialog).getByText("This file is code that runs on your site. LayoutHero never runs it.")).toBeInTheDocument();

    cleanup();
    setLocale("pl");
    openSite();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj plik…" }));
    const plDialog = screen.getByRole("dialog", { name: "Plik witryny" });
    const plPath = within(plDialog).getByRole("textbox", { name: "Ścieżka" });
    fireEvent.change(plPath, { target: { value: "page.html" } });
    expect(within(plDialog).getByText("Ten plik to kod, który uruchamia się w Twojej witrynie. LayoutHero nigdy go nie uruchamia.")).toBeInTheDocument();
  });

  it("refuses page collisions and reserved/invalid paths via commandErrorText, never raw", () => {
    openSite();
    fireEvent.click(screen.getByRole("button", { name: "Add a file…" }));
    const dialog = screen.getByRole("dialog", { name: "Site file" });
    const pathInput = within(dialog).getByRole("textbox", { name: "Path" });
    const saveButton = within(dialog).getByRole("button", { name: "Save" });

    fireEvent.change(pathInput, { target: { value: "about-us.html" } });
    fireEvent.click(saveButton);
    const pageAlert = within(dialog).getByRole("alert");
    expect(pageAlert).toHaveTextContent("The file “about-us.html” cannot be saved because page “About us” uses that file name.");
    expect(pageAlert.textContent).not.toContain("manifest.site.files");
    expect(pathInput).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(pathInput, { target: { value: "styles.css" } });
    fireEvent.click(saveButton);
    const reservedAlert = within(dialog).getByRole("alert");
    expect(reservedAlert).toHaveTextContent("This file path is reserved for files the export writes itself.");
    expect(reservedAlert.textContent).not.toContain("manifest.site.files");
  });
});

describe("Site settings: Delete file confirmation", () => {
  it("asks with the file name and deletes in one undo step", () => {
    const document = walk();
    document.manifest.site = {
      files: [
        { path: "llms.txt", text: "hi" },
        { path: "robots.txt", text: "Allow: /" },
      ],
    };
    const h = openSite(document);

    fireEvent.click(screen.getByRole("button", { name: "Delete llms.txt" }));
    const confirm = screen.getByRole("dialog", { name: "Delete llms.txt?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Delete llms.txt?" })).toBeNull();
    expect(h.batches).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Delete llms.txt" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete llms.txt" }));
    const confirmAgain = screen.getByRole("dialog", { name: "Delete llms.txt?" });
    fireEvent.click(within(confirmAgain).getByRole("button", { name: "Delete" }));
    expect(screen.queryByRole("dialog", { name: "Delete llms.txt?" })).toBeNull();
    expect(h.batches).toHaveLength(1);
    expect(h.operations()).toEqual([{ kind: "DeleteSiteFile", path: "llms.txt" }]);
    expect(h.store.getDocument().manifest.site?.files).toEqual([{ path: "robots.txt", text: "Allow: /" }]);
    expect(screen.queryByRole("button", { name: "Delete llms.txt" })).toBeNull();
  });
});

describe("Site settings: drafts, cancel, Escape and focus return", () => {
  it("keeps typed Site settings drafts when saving a file, and Cancel does not take back saved files", () => {
    const h = openSite();
    const siteDialog = screen.getByRole("dialog", { name: "Site settings" });
    const addressInput = within(siteDialog).getByRole("textbox", { name: "Address" }) as HTMLInputElement;
    const hiddenCheck = within(siteDialog).getByRole("checkbox", { name: "Hide the whole site" }) as HTMLInputElement;

    fireEvent.change(addressInput, { target: { value: "https://example.com/shop" } });
    fireEvent.click(hiddenCheck);

    fireEvent.click(within(siteDialog).getByRole("button", { name: "Add a file…" }));
    const fileDialog = screen.getByRole("dialog", { name: "Site file" });
    fireEvent.change(within(fileDialog).getByRole("textbox", { name: "Path" }), { target: { value: "llms.txt" } });
    fireEvent.change(within(fileDialog).getByRole("textbox", { name: "Contents" }), { target: { value: "hello" } });
    fireEvent.click(within(fileDialog).getByRole("button", { name: "Save" }));

    expect(addressInput.value).toBe("https://example.com/shop");
    expect(hiddenCheck.checked).toBe(true);
    expect(within(siteDialog).getByRole("button", { name: "Edit llms.txt" })).toBeInTheDocument();

    // Cancel of Site settings closes without undoing the saved file.
    fireEvent.click(within(siteDialog).getByRole("button", { name: "Cancel" }));
    expect(h.onClose).toHaveBeenCalledTimes(1);
    expect(h.store.getDocument().manifest.site).toEqual({
      files: [{ path: "llms.txt", text: "hello" }],
    });

    // Saving Site settings afterwards writes SetSite without losing the saved file.
    cleanup();
    const h2 = openSite(h.store.getDocument());
    const siteDialog2 = screen.getByRole("dialog", { name: "Site settings" });
    fireEvent.change(within(siteDialog2).getByRole("textbox", { name: "Address" }), { target: { value: "https://example.com" } });
    fireEvent.click(within(siteDialog2).getByRole("button", { name: "Save" }));
    expect(h2.store.getDocument().manifest.site).toEqual({
      url: "https://example.com",
      files: [{ path: "llms.txt", text: "hello" }],
    });
  });

  it("closes only the front window on Escape and returns focus to the button that opened it", () => {
    const document = walk();
    document.manifest.site = { files: [{ path: "llms.txt", text: "hi" }] };
    const h = openSite(document);

    const editButton = screen.getByRole("button", { name: "Edit llms.txt" });
    editButton.focus();
    fireEvent.click(editButton);
    const fileDialog = screen.getByRole("dialog", { name: "Site file" });
    fireEvent.change(within(fileDialog).getByRole("textbox", { name: "Contents" }), { target: { value: "changed" } });

    // Escape on Site file with unsaved text opens Discard changes?.
    fireEvent.keyDown(window.document, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Discard changes?" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Site file" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Site settings" })).toBeInTheDocument();
    expect(h.onClose).not.toHaveBeenCalled();

    // Escape on Discard changes? closes only Discard changes?.
    fireEvent.keyDown(window.document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Site file" })).toBeInTheDocument();
    expect(h.onClose).not.toHaveBeenCalled();

    // Confirm Discard closes Site file and returns focus to Edit llms.txt.
    fireEvent.keyDown(window.document, { key: "Escape" });
    fireEvent.click(within(screen.getByRole("dialog", { name: "Discard changes?" })).getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("dialog", { name: "Site file" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Site settings" })).toBeInTheDocument();
    expect(window.document.activeElement).toBe(editButton);
    expect(h.onClose).not.toHaveBeenCalled();
  });
});
