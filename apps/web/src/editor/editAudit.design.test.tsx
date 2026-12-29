// Accepted VALUE_NOT_LINKED findings are neither counted nor listed in the audit panel; an open one
// has an "Open" button that takes the person to the design-system window at that value.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseId, type Document } from "@layouthero/core";
import type { QualityIssue } from "@layouthero/quality";
import { pageActionDocument } from "../canvas/pageActions.fixture.ts";
import { EditAuditPanel } from "./EditAuditPanel.tsx";
import type { EditAuditState, EditAuditStore } from "./useEditAudit.ts";

afterEach(cleanup);

const evidence = { revision: 1, snapshotHash: "sha256:x" };

function designIssue(accepted: boolean): QualityIssue {
  return {
    ruleId: "VALUE_NOT_LINKED",
    severity: "info",
    nodeIds: [parseId("one")],
    message: "Value #C81E28 (color:#c81e28) is written by hand in 1 place instead of taking a variable.",
    design: {
      key: "color:#c81e28",
      kind: "color",
      label: "#C81E28",
      places: [{ where: "layer", holderId: "p-a", holderName: "Home", nodeId: "one", nodeName: "one", property: "fill" }],
      matches: [{ id: "Primary", name: "Primary" }],
      accepted,
    },
    evidence,
  };
}

function storeWith(issues: QualityIssue[]): EditAuditStore {
  const state: EditAuditState = { result: { documentId: "doc", revision: 1, issues, engine: true }, pending: false, failed: false };
  return { subscribe: () => () => {}, get: () => state };
}

function openPanel(issues: QualityIssue[], onOpenDesignSystem: (key: string) => void) {
  const document: Document = pageActionDocument();
  render(
    <EditAuditPanel
      store={storeWith(issues)}
      document={document}
      pageId="p-a"
      onSelect={() => {}}
      onCommand={vi.fn(() => ({ ok: true, value: { revision: 2 } }) as never)}
      onOpenDesignSystem={onOpenDesignSystem}
    />,
  );
  fireEvent.click(screen.getByTestId("edit-audit-toggle"));
}

describe("EditAuditPanel and VALUE_NOT_LINKED", () => {
  it("hides an accepted finding and opens the window at an open one", () => {
    const onOpen = vi.fn();
    openPanel([designIssue(true), designIssue(false)], onOpen);
    expect(screen.getByTestId("edit-audit-toggle")).toHaveTextContent("Uwagi audytu: 1");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("edit-audit-open-design-system"));
    expect(onOpen).toHaveBeenCalledWith("color:#c81e28");
  });

  it("lists other rules as before", () => {
    openPanel([
      { ruleId: "KEYBOARD_PATH_MISSING", severity: "warning", nodeIds: [parseId("one")], message: "no name", evidence },
    ], vi.fn());
    expect(screen.getByTestId("edit-audit-toggle")).toHaveTextContent("Uwagi audytu: 1");
    expect(screen.getByRole("listitem")).toBeTruthy();
  });
});
