import { describe, expect, it } from "vitest";
import { validateOperationBatch } from "./operation-validation";

const batch = (operations: unknown[]) => ({ schema_version: "1", document_id: "doc", commands: operations });

describe("collection commands of a proposal", () => {
  it("are accepted with their fields and refused without them", () => {
    const id = { value: "c" };
    const accepted = validateOperationBatch(
      batch([
        { kind: "CreateTokenCollection", collection: { id, name: "Sizes" } },
        { kind: "UpdateTokenCollection", id, patch: { name: "Widths" } },
        { kind: "MoveTokenCollection", id, before: null },
        { kind: "MoveTokens", ids: [{ value: "a" }], before: { value: "b" } },
        { kind: "DeleteTokenCollection", id },
      ]),
    );
    expect(accepted.ok ? [] : accepted.error.issues).toEqual([]);
    for (const wrong of [
      { kind: "CreateTokenCollection", collection: { id } },
      { kind: "MoveTokens", ids: [], before: null },
      { kind: "MoveTokenCollection", id, before: "c" },
    ]) {
      expect(validateOperationBatch(batch([wrong])).ok, JSON.stringify(wrong)).toBe(false);
    }
  });
});
