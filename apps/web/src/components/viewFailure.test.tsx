import * as React from "react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ViewErrorBoundary, ViewFaultProbe } from "./ViewErrorBoundary.tsx";
import {
  clearViewFailures,
  hasAnySafeMode,
  isSafeMode,
  readViewFailureCounts,
  recordViewFailure,
  VIEW_FAILURES_STORAGE_KEY,
} from "./viewSafeMode.ts";
import { readViewFault, setViewFault, VIEW_FAULT_STORAGE_KEY } from "./viewFaultInjection.ts";

function Throwing({ message = "boom", onRender }: { message?: string; onRender?: () => void }) {
  onRender?.();
  throw new Error(message);
}

function EditorWithSibling({ onRender }: { onRender?: () => void }) {
  const [text, setText] = React.useState("unsaved draft");
  return (
    <div>
      <label htmlFor="draft">Szkic</label>
      <input id="draft" value={text} onChange={(event) => setText(event.target.value)} />
      <ViewErrorBoundary scope="inspector" label="Inspektor">
        <Throwing message="the inspector failed" onRender={onRender} />
      </ViewErrorBoundary>
    </div>
  );
}

describe("RS16 view error boundaries", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    sessionStorage.clear();
    consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it("isolates an inspector exception and keeps the document and unsaved edits outside the broken panel", () => {
    render(<EditorWithSibling />);
    const fallback = screen.getByTestId("view-error-inspector");
    expect(fallback).toHaveAttribute("role", "alert");
    expect(fallback).toHaveTextContent("Widok „Inspektor” napotkał błąd.");
    expect(fallback).toHaveTextContent("the inspector failed");
    expect(fallback).toHaveTextContent("Dokument i niezapisane zmiany pozostają w edytorze");
    const input = screen.getByLabelText("Szkic") as HTMLInputElement;
    expect(input.value).toBe("unsaved draft");
    fireEvent.change(input, { target: { value: "nadal w pamięci" } });
    expect(input.value).toBe("nadal w pamięci");
    expect(readViewFailureCounts()).toEqual({ inspector: 1 });
    expect(isSafeMode("inspector")).toBe(false);
  });

  it("offers recovery download outside the broken panel and reports success or failure", async () => {
    const onDownloadRecovery = vi.fn(async () => true);
    render(
      <ViewErrorBoundary
        scope="inspector"
        label="Inspektor"
        onDownloadRecovery={onDownloadRecovery}
      >
        <Throwing message="the inspector failed" />
      </ViewErrorBoundary>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pobierz kopię odzyskiwania" }));
    await waitFor(() => expect(onDownloadRecovery).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("view-recovery-status")).toHaveTextContent(
      "Pobrano kopię odzyskiwania z bieżącego stanu edytora.",
    );

    const failing = vi.fn(async () => false);
    render(
      <ViewErrorBoundary
        scope="renderer"
        label="Renderer"
        onDownloadRecovery={failing}
      >
        <Throwing message="the renderer failed" />
      </ViewErrorBoundary>,
    );
    const buttons = screen.getAllByRole("button", { name: "Pobierz kopię odzyskiwania" });
    fireEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() => expect(failing).toHaveBeenCalledTimes(1));
    const statuses = await screen.findAllByTestId("view-recovery-status");
    expect(statuses[statuses.length - 1]).toHaveTextContent(
      "Nie udało się pobrać kopii odzyskiwania.",
    );
  });

  it("opens safe mode on the second failure without a restart loop", () => {
    let renders = 0;
    const onSafeMode = vi.fn();
    render(
      <ViewErrorBoundary scope="inspector" label="Inspektor" onSafeMode={onSafeMode}>
        <Throwing message="powtarzalny błąd" onRender={() => { renders += 1; }} />
      </ViewErrorBoundary>,
    );
    const rendersAfterFirstFailure = renders;
    expect(rendersAfterFirstFailure).toBeGreaterThanOrEqual(1);
    expect(rendersAfterFirstFailure).toBeLessThanOrEqual(2);
    expect(screen.getByTestId("view-error-inspector")).toHaveAttribute("data-safe-mode", "false");
    fireEvent.click(screen.getByRole("button", { name: "Spróbuj ponownie" }));
    const fallback = screen.getByTestId("view-error-inspector");
    expect(fallback).toHaveAttribute("data-safe-mode", "true");
    expect(fallback).toHaveTextContent("Tryb bezpieczny");
    expect(fallback).toHaveTextContent("Nie przeładowano karty, więc nie ma pętli restartów.");
    const rendersAfterSafeMode = renders;
    expect(rendersAfterSafeMode).toBeGreaterThan(rendersAfterFirstFailure);
    expect(rendersAfterSafeMode).toBeLessThanOrEqual(4);
    expect(onSafeMode).toHaveBeenCalledWith("inspector");
    expect(isSafeMode("inspector")).toBe(true);
    expect(hasAnySafeMode()).toBe(true);
    // Safe mode fallback stays stable; the broken child is not rendered again.
    expect(screen.getByRole("button", { name: "Wyłącz tryb bezpieczny" })).toBeInTheDocument();
    expect(renders).toBe(rendersAfterSafeMode);
  });

  it("clears failures and fault injection only on an explicit safe-mode exit", () => {
    function FaultChild() {
      if (readViewFault("inspector")) throw new Error("awaria");
      return <p data-testid="fault-child-ok">widok działa</p>;
    }
    sessionStorage.setItem(VIEW_FAILURES_STORAGE_KEY, JSON.stringify({ inspector: 2 }));
    setViewFault("inspector");
    render(
      <ViewErrorBoundary scope="inspector" label="Inspektor">
        <FaultChild />
      </ViewErrorBoundary>,
    );
    expect(screen.getByTestId("view-error-inspector")).toHaveAttribute("data-safe-mode", "true");
    fireEvent.click(screen.getByRole("button", { name: "Wyłącz tryb bezpieczny" }));
    expect(screen.queryByTestId("view-error-inspector")).not.toBeInTheDocument();
    expect(screen.getByTestId("fault-child-ok")).toHaveTextContent("widok działa");
    expect(readViewFailureCounts()).toEqual({});
    expect(readViewFault("inspector")).toBe(false);
  });

  it("keeps failure counters per scope and clears them independently", () => {
    expect(recordViewFailure("panel")).toBe(1);
    expect(recordViewFailure("panel")).toBe(2);
    expect(recordViewFailure("renderer")).toBe(1);
    expect(isSafeMode("panel")).toBe(true);
    expect(isSafeMode("renderer")).toBe(false);
    clearViewFailures("panel");
    expect(isSafeMode("panel")).toBe(false);
    expect(readViewFailureCounts()).toEqual({ renderer: 1 });
    clearViewFailures();
    expect(readViewFailureCounts()).toEqual({});
  });

  it("shell fallback points to the projects page for recovery when no session callback exists", () => {
    render(
      <ViewErrorBoundary scope="shell" label="Powłoka aplikacji">
        <Throwing message="the shell failed" />
      </ViewErrorBoundary>,
    );
    const fallback = screen.getByTestId("view-error-shell");
    expect(fallback).toHaveTextContent("the shell failed");
    const link = screen.getByRole("link", { name: /Przejdź do projektów/ });
    expect(link).toHaveAttribute("href", "/projects");
  });

  it("fault injection is inert unless explicitly enabled for a scope", () => {
    expect(readViewFault("inspector")).toBe(false);
    setViewFault("inspector");
    expect(sessionStorage.getItem(VIEW_FAULT_STORAGE_KEY)).toBe("inspector");
    expect(readViewFault("inspector")).toBe(true);
    expect(readViewFault("renderer")).toBe(false);
    setViewFault(null);
    expect(readViewFault("inspector")).toBe(false);
    render(<ViewFaultProbe scope="inspector" />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
