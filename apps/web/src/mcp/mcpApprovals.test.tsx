import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { McpApprovalsCard } from "./McpApprovalsCard.tsx";

afterEach(cleanup);

it("names every approval command and offers no approve control the browser cannot honour", () => {
  render(<McpApprovalsCard />);
  const card = screen.getByRole("article", { name: /zgody|approvals/i });
  for (const action of ["list", "approve <id>", "reject <id>", "revoke <id>"]) {
    expect(card.textContent).toContain(`layouthero mcp approvals ${action} --file document.json`);
  }
  expect(screen.queryAllByRole("button")).toEqual([]);
});
