// Two VALUE_NOT_LINKED findings can name the same layers with different values; their issue keys must say
// which value, not just which layers.
import { describe, expect, it } from "vitest";
import { parseId } from "@layouthero/core";
import { issueKey } from "./autofix";
import type { QualityIssue } from "./types";

const designIssue = (key: string, ids: string[]): QualityIssue => ({
  ruleId: "VALUE_NOT_LINKED",
  severity: "info",
  nodeIds: ids.map((id) => parseId(id)),
  message: `Value ${key} is written by hand.`,
  design: { key, kind: "color", label: key, places: [], matches: [], accepted: false },
  evidence: { revision: 1, snapshotHash: "sha256:test" },
});

describe("issueKey for design findings", () => {
  it("names the design key, without layer ids, so two values on the same layers differ", () => {
    const red = designIssue("color:#c81e28", ["dual", "other"]);
    const gap = designIssue("spacing:16", ["dual"]);
    expect(issueKey(red)).toBe("VALUE_NOT_LINKED:color:#c81e28");
    expect(issueKey(gap)).toBe("VALUE_NOT_LINKED:spacing:16");
    expect(issueKey(red)).not.toBe(issueKey(gap));
    expect(issueKey(red)).not.toContain("dual");
  });

  it("keeps the layer ids for findings without a design", () => {
    const plain: QualityIssue = {
      ruleId: "CONTRAST_LOW",
      severity: "error",
      nodeId: parseId("text-1"),
      message: "Low contrast.",
      evidence: { revision: 1, snapshotHash: "sha256:test" },
    };
    expect(issueKey(plain)).toBe("CONTRAST_LOW:text-1");
  });
});
