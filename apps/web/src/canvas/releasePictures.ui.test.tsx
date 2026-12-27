import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Document, LibraryRelease } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { ReleasePictures } from "./ReleasePictures.tsx";
import { makeDsDoc, textCard } from "./dsUi.fixture.tsx";

afterEach(cleanup);

const text = (document: Document) => JSON.stringify(document.components.map((component) => component.nodes));

function engine() {
  const drawn: string[] = [];
  const renderer = {
    projectShapes: (document: Document, width: number, height: number) => {
      drawn.push(text(document));
      return { png: new Uint8Array([1]), rgba: new Uint8Array(4), width, height, nodes: [] };
    },
    dispose: () => undefined,
  } as unknown as RustRenderer;
  return { drawn, load: async () => renderer };
}

describe("the components of a published version", () => {
  it("are drawn as the version has them, and only when asked for", async () => {
    const { drawn, load } = engine();
    const document = makeDsDoc({ components: [textCard("card", "Card now", "Changed later")], nodes: [] });
    const release = { version: "1.0", components: [textCard("card", "Card then", "As published")] } as LibraryRelease;
    render(<ReleasePictures document={document} release={release} loadRenderer={load} />);
    expect(screen.queryByText("Card then")).toBeNull();
    const details = screen.getByText("Pokaż komponenty").closest("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(screen.getByText("Card then")).toBeVisible();
    await waitFor(() => expect(document && drawn.length).toBe(1));
    expect(drawn[0]).toContain("As published");
    expect(drawn[0]).not.toContain("Changed later");
  });
});
