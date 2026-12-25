// V5-E02: a text style shows its sample with the files the canvas draws it with.
import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { parseId, type ProjectFont, type Token } from "@layouthero/core";
import { keepFontFile } from "@layouthero/renderer";
import { LibraryPanel } from "./LibraryPanel.tsx";
import { StoreHarness, createApi, makeDsDoc } from "./dsUi.fixture.tsx";

const box: ProjectFont = { sha256: "ab".repeat(32), family: "Box Sans", name: "box.ttf", weight: 700, license: "not stated", source: { kind: "file" } };
const style: Token = { id: parseId("heading"), name: "text.heading", kind: { kind: "typography" }, alias: null, value: { font_family: "Box Sans", font_size: 26, line_height: 34, font_weight: 400 } };

describe("the samples of a text style", () => {
  it("are written with the project font the style uses, in the list and in the form", async () => {
    const user = userEvent.setup();
    const api = createApi({ ...makeDsDoc({ components: [], nodes: [] }), tokens: [style], fonts: [box] });
    const view = render(
      <StoreHarness api={api}>
        {(p) => <LibraryPanel document={p.document} pageId="page-1" selection={[]} onCommand={p.onCommand} onPreview={p.onPreview} />}
      </StoreHarness>,
    );
    await user.selectOptions(screen.getByTestId("library-section"), "typography");
    const sample = view.container.querySelector<HTMLElement>(".lh-library-sample")!;
    expect(sample.style.fontFamily).toContain("LayoutHero font-abababababababab");
    // The file has one weight, and that one is drawn.
    expect(sample.style.fontWeight).toBe("700");

    await user.click(screen.getByRole("button", { name: /text\.heading|heading/ }));
    const preview = view.container.ownerDocument.querySelector<HTMLElement>(".lh-library-type-preview")!;
    expect(preview.style.fontFamily).toContain("LayoutHero font-abababababababab");
    expect(preview.style.fontWeight).toBe("700");
  });

  it("brings to the page a file that is read only after the panel is open", () => {
    const added: string[] = [];
    vi.stubGlobal("FontFace", class { constructor(readonly family: string) {} });
    Object.defineProperty(document, "fonts", { configurable: true, value: { add: (face: { family: string }) => added.push(face.family) } });
    const api = createApi({ ...makeDsDoc({ components: [], nodes: [] }), tokens: [style], fonts: [box] });
    render(
      <StoreHarness api={api}>
        {(p) => <LibraryPanel document={p.document} pageId="page-1" selection={[]} onCommand={p.onCommand} onPreview={p.onPreview} />}
      </StoreHarness>,
    );
    act(() => keepFontFile(box.sha256, new Uint8Array([1])));
    expect(added).toContain("LayoutHero font-abababababababab");
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, "fonts");
  });
});
