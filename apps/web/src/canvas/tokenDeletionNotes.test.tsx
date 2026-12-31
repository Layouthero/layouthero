import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TokenDeletionNotes } from "./TokenDeletionNotes.tsx";

const names = Array.from({ length: 11 }, (_, index) => `Warstwa ${index + 1}`);

describe("TokenDeletionNotes with many names", () => {
  it("says how many names are left out, and does not put a full stop behind three dots", () => {
    render(<TokenDeletionNotes changed={names} allowed={names.slice(0, 8)} />);
    expect(screen.getByText(/będą wyglądać inaczej/)).toHaveTextContent(/Warstwa 8 i jeszcze 3\.$/);
    expect(screen.getByText(/samodzielnie zmieniać/)).toHaveTextContent(/Warstwa 7, Warstwa 8\.$/);
  });
});
