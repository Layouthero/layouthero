// V5-E03: Play without a font of the build says so, and draws the frame again when the file has come.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { cjkFontFile, CJK_FONTS, parseId, type Document, type DocumentStore, type Node } from "@layouthero/core";
import { LocalProjectContext } from "../components/LocalProjectContext";
import { Play, type PlayRasterize } from "./Play";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject";

let kit: PlanTestKit;

/** One frame with one text; `cjk` turns the switch of the project on. */
function doc(characters: string, cjk: boolean): Document {
  const base = {
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 120, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  };
  const nodes = [
    { ...base, id: parseId("fa"), kind: "frame", name: "Ramka A", parent_id: null, children: [parseId("t")] },
    { ...base, id: parseId("t"), kind: "text", name: "Napis", parent_id: parseId("fa"), children: [], text: { characters, font_family: "Inter", font_size: 16 } },
  ] as unknown as Node[];
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "Strona", nodes, ordered_root_ids: [parseId("fa")], prototype: { start_frame_id: parseId("fa"), links: [] } }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
    ...(cjk ? { script_fonts: { cjk: "ja" } } : {}),
  } as unknown as Document;
}

const drawn = vi.fn();
const rasterize: PlayRasterize = async (frameId) => {
  drawn(frameId);
  return { ok: true, raster: { frameId, src: "data:image/png;base64,iVBORw0KGgo=", width: 200, height: 120, scale: 2, nodeRects: {} } };
};

async function renderPlay(document: Document) {
  const entry = await kit.project("p1", {});
  const project = { ...entry.project, commands: { getDocument: () => document, getSnapshot: () => document } as unknown as DocumentStore };
  return render(
    <LocalProjectContext.Provider value={project}>
      <MemoryRouter initialEntries={["/p/p1/play"]}>
        <Routes>
          <Route path="/p/:projectId/play" element={<Play rasterize={rasterize} />} />
        </Routes>
      </MemoryRouter>
    </LocalProjectContext.Provider>,
  );
}

const font = CJK_FONTS.find((entry) => entry.language === "ja" && entry.weight === 400)!;
/** Fetched by scripts/fonts and not in Git. */
const FILE = resolve(process.cwd(), "public/fonts", cjkFontFile(font));

describe("Play and a font of the build", () => {
  beforeEach(() => {
    window.localStorage.clear();
    drawn.mockClear();
    kit = createPlanTestKit("layouthero-play-fonts");
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await kit.dispose();
  });

  it("asks for no font and says nothing for a project without such letters", async () => {
    const fetch = vi.fn(async (_url: string) => new Response("no", { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    await renderPlay(doc("Latin only", false));
    await screen.findByTestId("play-frame-img");
    expect(fetch.mock.calls.filter(([url]) => String(url).includes("/fonts/"))).toEqual([]);
    expect(screen.queryByTestId("play-font-missing")).toBeNull();
  });

  it("says that the emoji did not load", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    await renderPlay({ ...doc("\u{1F600}", false), script_fonts: { emoji: true } } as unknown as Document);
    expect(await screen.findByTestId("play-font-missing")).toHaveTextContent("Nie udało się wczytać emoji z aplikacji.");
  });

  it.skipIf(!existsSync(FILE))("says that the font did not load, and after Try again draws the frame once more", async () => {
    let online = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (!online) throw new TypeError("offline");
      return new Response(new Uint8Array(readFileSync(resolve(process.cwd(), `public${url}`))));
    }));
    const user = userEvent.setup();
    await renderPlay(doc("かな", true));
    const note = await screen.findByTestId("play-font-missing");
    expect(note).toHaveTextContent("Nie udało się wczytać czcionki (japoński) z aplikacji.");
    await screen.findByTestId("play-frame-img");
    const before = drawn.mock.calls.length;
    online = true;
    await user.click(screen.getByRole("button", { name: "Spróbuj ponownie" }));
    await waitFor(() => expect(screen.queryByTestId("play-font-missing")).toBeNull());
    await waitFor(() => expect(drawn.mock.calls.length).toBeGreaterThan(before));
  });
});
