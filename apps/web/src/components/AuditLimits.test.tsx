import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { AuditLimits } from "./AuditLimits.tsx";

it("says what the audit does not check, and opens by itself when texts could not be measured", () => {
  const { rerender } = render(<AuditLimits measured />);
  expect(screen.getByTestId("audit-limits")).not.toHaveAttribute("open");
  expect(screen.getByText(/Brak uwag nie znaczy, że projekt spełnia WCAG/)).toBeInTheDocument();
  expect(screen.queryByText(/silnik płótna się nie uruchomił/)).not.toBeInTheDocument();
  rerender(<AuditLimits measured={false} />);
  expect(screen.getByText(/silnik płótna się nie uruchomił/)).toBeInTheDocument();
});
