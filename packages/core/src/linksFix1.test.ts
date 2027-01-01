import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/links-fix-cases.json";
import { componentUsesSiteLink, isSiteTarget, nodeUsesSiteLink } from "./links";

describe("isSiteTarget", () => {
  it("only a leading page: or node: is a site target", () => {
    for (const entry of cases.is_site_target) {
      expect(isSiteTarget(entry.input), entry.input).toBe(entry.expected);
    }
  });

  it("asks the gate only for site links in layers, overrides and runs", () => {
    for (const entry of cases.gate_nodes) {
      expect(nodeUsesSiteLink(entry.node as Record<string, unknown>), entry.name).toBe(entry.expected);
    }
  });

  it("asks the gate only for site links in component defaults and variants", () => {
    for (const entry of cases.gate_components) {
      expect(componentUsesSiteLink(entry.component as Record<string, unknown>), entry.name).toBe(entry.expected);
    }
  });
});
