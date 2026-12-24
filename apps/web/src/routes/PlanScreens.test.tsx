import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { BriefDocument } from "@layouthero/core";
import type { FrameRasterResult } from "../play/framePreview.ts";
import { pl } from "../i18n/index.ts";
import { PlanScreens } from "./PlanScreens.tsx";

const brief = {
  requirements: [{ id: "r1", title: "Wybrać szlak" }],
  screens: [
    { id: "s1", name: "Lista", frameId: "f1", requirementId: "r1", states: [] },
    { id: "s2", name: "Mapa", frameId: "gone", requirementId: "r1", states: [] },
    { id: "s3", name: "Profil", frameId: null, requirementId: "r1", states: [] },
    { id: "s4", name: "Błąd", frameId: "f2", requirementId: "r1", states: [] },
  ],
} as unknown as BriefDocument;

describe("the screens of the plan", () => {
  it("shows the drawn frame next to what was planned, with one link to it, and says when there is no frame", async () => {
    const draw = vi.fn(async (frameId: string): Promise<FrameRasterResult> =>
      frameId === "f1" ? { ok: true, raster: { frameId, src: "data:image/png;base64,AA==", width: 390, height: 844, scale: 1 } } : { ok: false, error: "RENDER" });
    const { container } = render(
      <MemoryRouter>
        <PlanScreens brief={brief} frames={[{ id: "f1", name: "1. Lista" }, { id: "f2", name: "4. Błąd" }]} openPathOf={(id) => `/p/x/design/p?node=${id}`} withStates={false} draw={draw} />
      </MemoryRouter>,
    );
    const [first, missing, none, failed] = screen.getAllByRole("listitem");
    await vi.waitFor(() => expect(first!.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,AA=="));
    expect(within(first!).getAllByRole("link")).toHaveLength(1);
    expect(within(first!).getByRole("link", { name: "Otwórz w Design: 1. Lista" })).toHaveAttribute("href", "/p/x/design/p?node=f1");
    expect(within(missing!).getByRole("status")).toHaveTextContent(pl["plan.frameMissing"]);
    expect(within(none!).getByText(pl["plan.noFrame"])).toBeInTheDocument();
    // A frame that could not be drawn still has its link.
    await vi.waitFor(() => expect(failed!.querySelector("[data-picture=failed]")).not.toBeNull());
    expect(within(failed!).getByRole("link")).toBeInTheDocument();
    expect(draw.mock.calls.map(([id]) => id)).toEqual(["f1", "f2"]);
    expect(container.querySelectorAll("img")).toHaveLength(1);
  });
});
