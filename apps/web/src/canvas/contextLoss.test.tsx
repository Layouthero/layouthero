import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CommandError, fromJson, type Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { CANVAS_FAULT_STORAGE_KEY } from "./canvasFaultInjection.ts";
import { pl } from "../i18n/pl.ts";

/**
 * D35: canvas 2D context loss is a real, recoverable state. The viewport listens to the canvas
 * `contextlost` / `contextrestored` events, locks editing while the context is gone, offers a
 * retry, falls back to a software canvas when it can, and otherwise opens safe mode with a
 * working rescue export.
 */

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);

const putImageData = vi.fn();
let contextLost = false;
const contextOptions: Array<unknown> = [];

function mockEnvironment() {
  putImageData.mockClear();
  contextOptions.length = 0;
  contextLost = false;
  vi.stubGlobal(
    "ImageData",
    class {
      data: Uint8ClampedArray;
      constructor(
        public width: number,
        public height: number,
      ) {
        this.data = new Uint8ClampedArray(width * height * 4);
      }
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((_kind: string, options?: { willReadFrequently?: boolean }) => {
    contextOptions.push(options);
    return {
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData,
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      // A software-backed (willReadFrequently) context is not affected by the lost GPU context.
      isContextLost: () => contextLost && !options?.willReadFrequently,
    } as unknown as CanvasRenderingContext2D;
  }) as unknown as HTMLCanvasElement["getContext"]);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800, toJSON: () => ({}),
  });
}

function fakeRenderer(): RustRenderer {
  const shapes = (doc: Document, width: number, height: number) => ({
    revision: doc.manifest.revision,
    width,
    height,
    layoutContentHash: "fixed",
    nodes: [],
    diagnostics: [],
    png: new Uint8Array(),
    rgba: new Uint8Array(width * height * 4),
  });
  return {
    project: shapes,
    projectWire: shapes,
    projectShapes: shapes,
    projectShapesWire: shapes,
    hitTest: () => null,
    dispose: () => {},
  } as unknown as RustRenderer;
}

function mount(extra: { onRescueExport?: () => Promise<boolean>; onCommand?: ReturnType<typeof vi.fn> } = {}) {
  const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
  const page = document.manifest.pages[0]!;
  const target = page.nodes.find((n) => n.parent_id)!;
  const onCommand =
    extra.onCommand ??
    vi.fn(() => ({ ok: false as const, error: new CommandError("VALIDATION", "stub") }));
  render(
    <CanvasViewport
      document={document}
      pageId={page.id.value}
      tool="select"
      onToolChange={() => undefined}
      selection={[target.id.value]}
      onSelectionChange={() => undefined}
      onCommand={onCommand}
      initialCamera={{ x: 0, y: 0, zoom: 1 }}
      loadRenderer={async () => fakeRenderer()}
      onRescueExport={extra.onRescueExport}
    />,
  );
  return { onCommand };
}

const view = () => screen.getByRole("application", { name: "Płótno projektu" });
const canvas = () => view().querySelector("canvas")!;
const lose = () => act(() => void canvas().dispatchEvent(new Event("contextlost", { cancelable: true })));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.removeItem(CANVAS_FAULT_STORAGE_KEY);
});

describe("D35 canvas context loss", () => {
  it("shows a Polish alert with a retry, locks editing, and returns to normal on contextrestored", async () => {
    mockEnvironment();
    const { onCommand } = mount();
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
    expect(view()).toHaveAttribute("data-context-lost", "no");
    expect(screen.queryByTestId("canvas-context-banner")).toBeNull();

    lose();
    const banner = screen.getByTestId("canvas-context-banner");
    expect(banner).toHaveAttribute("role", "alert");
    expect(banner).toHaveTextContent(pl["viewport.report.contextLost"]);
    expect(screen.getByTestId("canvas-context-retry")).toHaveTextContent(pl["viewError.retry"]);
    expect(view()).toHaveAttribute("data-context-lost", "yes");
    expect(view()).toHaveAttribute("aria-readonly", "true");

    // Editing is read-only while the context is gone.
    fireEvent.keyDown(view(), { key: "Delete" });
    expect(onCommand).not.toHaveBeenCalled();

    putImageData.mockClear();
    act(() => void canvas().dispatchEvent(new Event("contextrestored")));
    expect(screen.queryByTestId("canvas-context-banner")).toBeNull();
    expect(view()).toHaveAttribute("data-context-lost", "no");
    expect(view()).toHaveAttribute("data-device-mode", "gpu");
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
    fireEvent.keyDown(view(), { key: "Delete" });
    expect(onCommand).toHaveBeenCalled();
  });

  it("retry returns to normal when the context is back", async () => {
    mockEnvironment();
    mount();
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
    lose();
    putImageData.mockClear();
    fireEvent.click(screen.getByTestId("canvas-context-retry"));
    expect(screen.queryByTestId("canvas-context-banner")).toBeNull();
    expect(view()).toHaveAttribute("data-device-mode", "gpu");
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
  });

  it("falls back to CPU rendering with a software canvas when the context stays lost", async () => {
    mockEnvironment();
    const { onCommand } = mount();
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
    lose();
    contextLost = true;
    putImageData.mockClear();
    fireEvent.click(screen.getByTestId("canvas-context-retry"));

    expect(view()).toHaveAttribute("data-device-mode", "cpu");
    expect(view()).toHaveAttribute("data-context-lost", "no");
    const banner = screen.getByTestId("canvas-context-banner");
    expect(banner).toHaveAttribute("data-state", "cpu");
    expect(banner).toHaveTextContent(pl["viewport.report.cpuFallback"]);
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
    expect(contextOptions.some((o) => (o as { willReadFrequently?: boolean } | undefined)?.willReadFrequently === true)).toBe(true);
    fireEvent.keyDown(view(), { key: "Delete" });
    expect(onCommand).toHaveBeenCalled();
  });

  it("opens safe mode (read-only) with a working rescue export when CPU fallback is unavailable", async () => {
    mockEnvironment();
    const rescue = vi.fn(async () => true);
    const { onCommand } = mount({ onRescueExport: rescue });
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
    lose();
    sessionStorage.setItem(CANVAS_FAULT_STORAGE_KEY, "stuck-no-cpu");
    fireEvent.click(screen.getByTestId("canvas-context-retry"));

    const banner = screen.getByTestId("canvas-context-banner");
    expect(banner).toHaveAttribute("data-state", "safe");
    expect(banner).toHaveTextContent(pl["viewport.report.safeMode"]);
    expect(view()).toHaveAttribute("data-device-mode", "safe");
    expect(view()).toHaveAttribute("data-rescue-ready", "yes");

    fireEvent.keyDown(view(), { key: "Delete" });
    expect(onCommand).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("canvas-context-rescue"));
    await waitFor(() => expect(rescue).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("canvas-context-rescue-status")).toHaveTextContent(pl["viewError.recoveryDone"]);

    // The fault clears (real context back): retry leaves safe mode.
    sessionStorage.removeItem(CANVAS_FAULT_STORAGE_KEY);
    fireEvent.click(screen.getByTestId("canvas-context-retry"));
    expect(screen.queryByTestId("canvas-context-banner")).toBeNull();
    expect(view()).toHaveAttribute("data-device-mode", "gpu");
  });

  it("reports a failed rescue export", async () => {
    mockEnvironment();
    mount({ onRescueExport: async () => false });
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
    lose();
    fireEvent.click(screen.getByTestId("canvas-context-rescue"));
    expect(await screen.findByTestId("canvas-context-rescue-status")).toHaveTextContent(pl["viewError.recoveryFailed"]);
  });
});
