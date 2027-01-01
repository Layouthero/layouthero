// @vitest-environment jsdom
// What the fields say, what they refuse and how: nothing of the core reaches the person as it came.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePng } from "../export/pngEncode.test.util.ts";
import { setLocale } from "../i18n/index.ts";
import { drawSvg } from "./drawSvg.ts";
import { PageSettingsDialog } from "./PageSettingsDialog.tsx";
import { SiteSettingsDialog } from "./SiteSettingsDialog.tsx";
import { harness, shelf, walk } from "./harness.test.util.tsx";

vi.mock("./drawSvg.ts", () => ({ drawSvg: vi.fn() }));
vi.mock("../export/exportRunner.ts", () => ({
  startPicture: () => ({ promise: Promise.resolve({ ok: false, message: "no engine here" }), cancel: () => undefined }),
}));

const png = makePng(8, 8, 4, () => [0, 120, 0, 255]).png;

beforeEach(() => {
  setLocale("en");
  vi.mocked(drawSvg).mockReset();
  vi.mocked(drawSvg).mockResolvedValue(png);
});
afterEach(cleanup);

function openPage(document = walk()) {
  const h = harness(document);
  const assets = shelf();
  const onOpenSiteSettings = vi.fn();
  render(<h.Live>{(doc) => <PageSettingsDialog pageId="page-2" document={doc} assets={assets} onApply={h.onApply} onClose={vi.fn()} onOpenSiteSettings={onOpenSiteSettings} />}</h.Live>);
  return { ...h, assets, onOpenSiteSettings };
}
function openSite(document = walk()) {
  const h = harness(document);
  const assets = shelf();
  const onClose = vi.fn();
  render(<h.Live>{(doc) => <SiteSettingsDialog open document={doc} assets={assets} onApply={h.onApply} onClose={onClose} />}</h.Live>);
  return { ...h, assets, onClose };
}
const withAddress = () => {
  const document = walk();
  document.manifest.site = { url: "https://example.com" };
  return document;
};
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
const give = (label: string, file: File) => fireEvent.change(screen.getByLabelText(label, { selector: "input" }), { target: { files: [file] } });
const fileOf = (name: string, type: string, bytes: Uint8Array | string) => new File([bytes as BlobPart], name, { type });
const address = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Address" }), { target: { value } });

describe("what the fields say", () => {
  it("without an address the social picture cannot be written, and a button leads to the address", () => {
    const h = openPage();
    expect(screen.getByText("Without the address of the site, the website has no social picture.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Site settings" }));
    expect(h.onOpenSiteSettings).toHaveBeenCalled();
    cleanup();
    openPage(withAddress());
    expect(screen.queryByRole("button", { name: "Open Site settings" })).toBeNull();
  });

  it("hiding keeps nobody out", () => {
    openPage();
    expect(screen.getByRole("checkbox", { name: "Hide from search engines" })).toHaveAccessibleDescription("It keeps nobody out: it only asks search engines not to list this page.");
    cleanup();
    openSite();
    expect(screen.getByRole("checkbox", { name: "Hide the whole site" })).toHaveAccessibleDescription("It keeps nobody out: it only asks search engines not to list the site.");
  });

  it("with a folder in the address robots.txt is not read", () => {
    openSite();
    const note = /search engines will not read robots\.txt/;
    address("https://example.com");
    expect(screen.queryByText(note)).toBeNull();
    address("https://example.com/shop/");
    expect(screen.getByText(note)).toBeInTheDocument();
  });
});

describe("pictures", () => {
  it("draws an SVG chosen as the icon to PNG", async () => {
    const h = openSite();
    give("Choose an icon…", fileOf("mark.svg", "image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'));
    await screen.findAllByRole("img", { name: /Site icon at/ });
    expect(drawSvg).toHaveBeenCalledOnce();
    save();
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
    const [asset] = [...h.assets.assets.values()];
    expect(asset!.mimeType).toBe("image/png");
    expect([...asset!.bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it.each([
    ["an SVG with a script", fileOf("x.svg", "image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><script>alert(1)</script></foreignObject><image href="https://elsewhere.example/a.png"/></svg>'), /SVG refused/],
    ["a JPEG", fileOf("x.jpg", "image/jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), "Choose a PNG or SVG file."],
    ["words", fileOf("x.png", "image/png", "hello"), "Choose a PNG or SVG file."],
    ["a file over 1 MB", fileOf("big.png", "image/png", new Uint8Array(1024 * 1024 + 1)), /too large.*1 MB/],
  ])("refuses %s as the icon", async (_what, file, words) => {
    openSite();
    give("Choose an icon…", file);
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(screen.queryByRole("img", { name: /Site icon at/ })).toBeNull();
  });

  it("refuses a drawn icon that is over 1 MB", async () => {
    vi.mocked(drawSvg).mockResolvedValue(new Uint8Array(1024 * 1024 + 1));
    openSite();
    give("Choose an icon…", fileOf("mark.svg", "image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'));
    expect(await screen.findByRole("alert")).toHaveTextContent(/too large.*1 MB/);
  });

  it.each([
    ["words named .png", fileOf("x.png", "image/png", "hello"), "Choose a PNG or JPEG picture."],
    ["a GIF", fileOf("x.gif", "image/gif", "GIF89a"), "Choose a PNG or JPEG picture."],
    ["a file over 5 MB", fileOf("big.png", "image/png", new Uint8Array(5 * 1024 * 1024 + 1)), /too large.*5 MB/],
  ])("refuses %s as the social picture", async (_what, file, words) => {
    openPage(withAddress());
    give("Choose a file…", file);
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect((screen.getByRole("combobox", { name: "Social picture" }) as HTMLSelectElement).value).toBe("none");
  });
});

describe("refusals of the core", () => {
  it.each([
    ["http://example.com", "The address must start with https://. Nothing was changed."],
    ["https://exa mple.com", /spaces/],
    ["https://example.com/?a=1", /\?|#|query/i],
  ])("say %s in plain words, at the field", async (value, words) => {
    openSite();
    address(value);
    save();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(words);
    expect(alert.textContent).not.toMatch(/manifest|site\.url|web\./);
    expect(screen.getByRole("textbox", { name: "Address" })).toHaveAttribute("aria-invalid", "true");
    address("https://example.com");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("say a taken address name in plain words, in Polish too", async () => {
    setLocale("pl");
    const document = walk();
    document.manifest.pages[0]!.web = { path: "index" };
    openPage(document);
    fireEvent.change(screen.getByRole("textbox", { name: "Nazwa w adresie" }), { target: { value: "index" } });
    fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toMatch(/web\.path|belongs/);
    expect(alert.textContent).toMatch(/index/);
    expect(within(screen.getByRole("dialog")).getByRole("textbox", { name: "Nazwa w adresie" })).toHaveAttribute("aria-invalid", "true");
  });

  it("stop a title and a description that are too long before the core has to", () => {
    const h = openPage();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "x".repeat(121) } });
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "x".repeat(120) } });
    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), { target: { value: "x".repeat(321) } });
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(h.batches).toEqual([]);
  });
});
