// SE10: which messages the app listens to. The frame itself is tested in a real browser (exportPreview.browser.test.ts).
import { afterEach, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { ExportPreview, inlineImages } from "./ExportPreview.tsx";
import type { ExportBundle } from "./exportBundle.ts";

afterEach(cleanup);

it("hears only its own frame, with an opaque origin and the token", () => {
  const bundle = { revision: 7, files: [{ path: "a.html", kind: "html", mimeType: "text/html", size: 1, text: "<p>page</p>" }], images: [], fitted: { screens: [], pages: [] } } as unknown as ExportBundle;
  render(<ExportPreview bundle={bundle} />);
  const frame = screen.getByTestId("export-preview") as HTMLIFrameElement;
  const token = /name="lh-preview-token" content="([0-9a-f]{32})"/.exec(frame.getAttribute("srcdoc")!)![1];
  const ready = () => screen.getByTestId("export-preview-status").dataset.ready;
  const post = (data: unknown, origin = "null", source: Window | null = frame.contentWindow) =>
    act(() => void window.dispatchEvent(new MessageEvent("message", { data, origin, source })));
  const good = { token, type: "preview:ready" };
  post(good, "null", window);
  post(good, "null", null);
  post(good, "https://evil.example.com");
  post(good, window.location.origin);
  post({ ...good, token: "0".repeat(32) });
  post({ ...good, type: "preview:apply", operations: [], expected_revision: 7 });
  post("preview:ready");
  expect(ready()).toBe("false");
  post(good);
  expect(ready()).toBe("true");
});

it("puts images into the page and leaves out what is too large or no image", () => {
  const image = (path: string, mimeType = "image/png") => ({ path, mimeType, bytes: new Uint8Array([1, 2, 3]) });
  const html = 'url("assets/a") url("assets/b") url("assets/c")';
  expect(inlineImages(html, [image("assets/a"), image("assets/b", "text/html"), image("assets/c"), image("assets/unused")], 25)).toEqual({
    html: 'url("data:image/png;base64,AQID") url("assets/b") url("data:image/png;base64,AQID")',
    skipped: 1,
  });
  expect(inlineImages(html, [image("assets/a"), image("assets/c")], 4).skipped).toBe(1);
});

it("puts TrueType and OpenType fonts into the page, and nothing that is neither picture nor font", () => {
  const font = (path: string, mimeType: string) => ({ path, mimeType, bytes: new Uint8Array([1, 2, 3]) });
  expect(inlineImages('url("fonts/a.ttf") url("fonts/b.otf")', [font("fonts/a.ttf", "font/ttf"), font("fonts/b.otf", "font/otf")])).toEqual({
    html: 'url("data:font/ttf;base64,AQID") url("data:font/otf;base64,AQID")',
    skipped: 0,
  });
  // Neither a picture nor a font: stays out and is counted.
  expect(inlineImages('url("fonts/LICENSE.txt")', [font("fonts/LICENSE.txt", "text/plain;charset=utf-8")])).toEqual({ html: 'url("fonts/LICENSE.txt")', skipped: 1 });
});
