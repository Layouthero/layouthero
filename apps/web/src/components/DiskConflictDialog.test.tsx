import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { setLocale } from "../i18n/index.ts";
import { DiskConflictDialog } from "./DiskConflictDialog.tsx";

beforeEach(() => setLocale("en"));

function renderDialog(overrides: Partial<React.ComponentProps<typeof DiskConflictDialog>> = {}) {
  const props = {
    fileName: "a.lhproj",
    onKeepMine: vi.fn(),
    onSaveAs: vi.fn(),
    onOpenDisk: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  render(<DiskConflictDialog {...props} />);
  return props;
}

describe("DiskConflictDialog", () => {
  it("names the file and says what each choice loses", () => {
    renderDialog();
    expect(screen.getByRole("heading", { name: /a\.lhproj was changed outside LayoutHero/ })).toBeTruthy();
    expect(screen.getByText(/The disk version is lost/)).toBeTruthy();
    expect(screen.getByText(/saved as a named point first/)).toBeTruthy();
  });

  it("says what is in each version, and who wrote the file when it was another tab", () => {
    renderDialog({
      sides: {
        file: { title: "Theirs", updatedAt: "2026-03-02T10:00:00Z", pages: 1, layers: 1 },
        browser: { title: "Mine", updatedAt: "2026-03-03T10:00:00Z", pages: 2, layers: 5 },
        anotherTab: true,
      },
    });
    expect(screen.getByRole("heading", { name: "a.lhproj was written by another tab" })).toBeTruthy();
    expect(screen.getByText(/^“Theirs”: 1 page, 1 layer, last change .*March/)).toBeTruthy();
    expect(screen.getByText(/^“Mine”: 2 pages, 5 layers, last change .*March/)).toBeTruthy();
  });

  it("calls the chosen action and cancel closes", () => {
    const props = renderDialog();
    screen.getByRole("button", { name: /Keep mine/ }).click();
    expect(props.onKeepMine).toHaveBeenCalledOnce();
    screen.getByRole("button", { name: /Cancel/ }).click();
    expect(props.onCancel).toHaveBeenCalledOnce();
  });

  it("renders nothing without a conflict", () => {
    const { container } = render(
      <DiskConflictDialog fileName={null} onKeepMine={vi.fn()} onSaveAs={vi.fn()} onOpenDisk={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(container.textContent).toBe("");
  });
});
