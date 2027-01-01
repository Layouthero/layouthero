import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { setLocale, translateNow } from "../i18n/index.ts";
import { useSelectionSurface } from "./useSelectionSurface.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

const { planOutline, planFlatten } = vi.hoisted(() => ({
  planOutline: vi.fn(),
  planFlatten: vi.fn(),
}));

vi.mock("./outlineStroke.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./outlineStroke.ts")>();
  return { ...actual, planOutline, planFlatten };
});

const node = () => makeSurfaceNode("n1", { name: "Line", style: "ink" });
const document = () => makeSurfaceDocument([node()]);
const plan = (losses: Array<{ kind: string; name: string; what: string }>) => ({
  ok: true,
  operations: [{ kind: "UpdateNode", id: { value: "n1" }, patch: {} }],
  losses,
});

function setup(overrides: Record<string, unknown> = {}) {
  const onCommand = vi.fn(() => ({ ok: true, value: { revision: 2 } }));
  const onPreview = vi.fn(() => ({ ok: true, value: {} }));
  const hook = renderHook(
    ({ doc }: { doc: ReturnType<typeof document> }) =>
      useSelectionSurface({
        document: doc,
        pageId: "page-1",
        selection: ["n1"],
        canEdit: true,
        onCommand: onCommand as never,
        onPreview: onPreview as never,
        ...overrides,
      }),
    { initialProps: { doc: document() } },
  );
  return { hook, onCommand, onPreview };
}

beforeEach(() => {
  setLocale("en");
  planOutline.mockReset();
  planFlatten.mockReset();
});

describe("outline refusals and stale plans", () => {
  it("shows a sentence for a preview refusal, not the core's own text", async () => {
    planOutline.mockResolvedValue(plan([]));
    const { hook, onPreview } = setup();
    onPreview.mockReturnValue({
      ok: false,
      error: { code: "REVISION_CONFLICT", message: "raw developer text: revision 1 !== 2" },
    });
    act(() => hook.result.current.run("outline-stroke"));
    await waitFor(() => expect(hook.result.current.result).not.toBeNull());
    expect(hook.result.current.result?.ok).toBe(false);
    expect(hook.result.current.result?.message).toBe(translateNow("cmdErr.REVISION_CONFLICT"));
    expect(hook.result.current.result?.message).not.toContain("raw developer text");
  });

  it("shows a sentence for an applied refusal, not the core's own text", async () => {
    planOutline.mockResolvedValue(plan([]));
    const { hook, onCommand } = setup();
    onCommand.mockReturnValue({
      ok: false,
      error: { code: "NODE_NOT_FOUND", message: "raw: no node n1 in store" },
    });
    act(() => hook.result.current.run("outline-stroke"));
    await waitFor(() => expect(hook.result.current.result).not.toBeNull());
    expect(hook.result.current.result?.message).toBe(translateNow("cmdErr.NODE_NOT_FOUND"));
    expect(hook.result.current.result?.message).not.toContain("raw:");
  });

  it("says something when the engine itself breaks", async () => {
    planOutline.mockRejectedValue(new Error("renderer WASM artifact predates outlining strokes"));
    const { hook, onCommand } = setup();
    act(() => hook.result.current.run("outline-stroke"));
    await waitFor(() => expect(hook.result.current.result).not.toBeNull());
    expect(hook.result.current.result?.ok).toBe(false);
    expect(hook.result.current.result?.message).toBe(translateNow("projects.err.wystapilNieoczekiwanyBlad"));
    expect(onCommand).not.toHaveBeenCalled();
  });

  it("does nothing twice while the first plan is still being made", async () => {
    let release!: (value: ReturnType<typeof plan>) => void;
    planOutline.mockImplementation(
      () => new Promise<ReturnType<typeof plan>>((resolve) => (release = resolve)),
    );
    const { hook } = setup();
    act(() => {
      hook.result.current.run("outline-stroke");
      hook.result.current.run("outline-stroke");
    });
    expect(planOutline).toHaveBeenCalledTimes(1);
    await act(async () => release(plan([])));
    await waitFor(() => expect(hook.result.current.result?.ok).toBe(true));
    expect(planOutline).toHaveBeenCalledTimes(1);
  });

  it("makes the plan again when the document changed, and asks again when it loses more", async () => {
    planOutline
      .mockResolvedValueOnce(plan([{ kind: "fill", name: "Line", what: "f1" }]))
      .mockResolvedValue(plan([
        { kind: "fill", name: "Line", what: "f1" },
        { kind: "token", name: "Line", what: "width_token" },
        { kind: "style", name: "Line", what: "ink" },
      ]));
    const { hook, onCommand } = setup();
    act(() => hook.result.current.run("outline-stroke"));
    await waitFor(() => expect(hook.result.current.askedOutline).not.toBeNull());
    expect(hook.result.current.askedOutline?.lines).toHaveLength(1);
    // The document moves on while the question stands.
    const changed = document();
    changed.manifest.revision = 2;
    hook.rerender({ doc: changed });
    act(() => hook.result.current.askedOutline!.confirm());
    await waitFor(() => expect(hook.result.current.askedOutline?.lines[0]).toContain("its saved style"));
    expect(onCommand).not.toHaveBeenCalled();
    // Now nothing loses more: the fresh plan applies.
    act(() => hook.result.current.askedOutline!.confirm());
    await waitFor(() => expect(onCommand).toHaveBeenCalledTimes(1));
  });
});

describe("a layer that is in the way is named", () => {
  const hidden = () => makeSurfaceDocument([makeSurfaceNode("n1", { name: "Line", style: "ink", visible: false }), makeSurfaceNode("n2", { name: "Box" })]);

  it.each(["outline-stroke", "flatten"] as const)("%s says that the layer is hidden", (id) => {
    const { hook } = setup({ document: hidden(), selection: id === "flatten" ? ["n2", "n1"] : ["n1"] });
    expect(hook.result.current.unavailable[id]).toBe("Line is hidden.");
    act(() => hook.result.current.run(id));
    expect(hook.result.current.result?.message).toBe("Line is hidden.");
  });

  it.each(["outline-stroke", "flatten"] as const)("%s from the layer menu says the same", (id) => {
    const { hook } = setup({ document: hidden(), selection: [] });
    act(() => hook.result.current.runFor(["n1"], id));
    expect(hook.result.current.result?.message).toBe("Line is hidden.");
    expect(planOutline).not.toHaveBeenCalled();
    expect(planFlatten).not.toHaveBeenCalled();
  });
});

describe("what is said after an outline or a flatten", () => {
  it.each(["outline-stroke", "flatten"] as const)("%s: an undo takes the words away", async (id) => {
    planOutline.mockResolvedValue(plan([]));
    planFlatten.mockResolvedValue(plan([]));
    const { hook } = setup();
    act(() => hook.result.current.run(id));
    await waitFor(() => expect(hook.result.current.result?.ok).toBe(true));
    const later = document();
    later.manifest.revision = 3;
    hook.rerender({ doc: later });
    expect(hook.result.current.result).toBeNull();
  });

  it("one flattened layer is a path, not layers that are one", async () => {
    planFlatten.mockResolvedValue(plan([]));
    const { hook } = setup();
    act(() => hook.result.current.run("flatten"));
    await waitFor(() => expect(hook.result.current.result?.message).toBe("The layer is now a path."));
  });
});
