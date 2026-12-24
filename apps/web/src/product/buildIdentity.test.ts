import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { classifyBuild } from "@layouthero/quality";
import { currentBuildIdentity, currentBuildManifest } from "./buildIdentity";
import { HelpDrawer } from "../components/HelpDrawer";
import { LOCALE_STORAGE_KEY, resetLocaleCacheForTests } from "../i18n/index.ts";

describe("SE05 build identity (local build)", () => {
  beforeEach(() => {
    localStorage.removeItem(LOCALE_STORAGE_KEY);
    resetLocaleCacheForTests();
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem(LOCALE_STORAGE_KEY);
    resetLocaleCacheForTests();
  });

  it("classifies the local build as not official with at least one reason", () => {
    const result = currentBuildIdentity();
    expect(currentBuildManifest().name).toBe("LayoutHero (local build)");
    expect(result.identity).not.toBe("official");
    expect(result.identity).toBe("fork");
    expect(result.reasons.length).toBeGreaterThan(0);
  });

  it("never reports the official name with a fake fingerprint as official", () => {
    const result = classifyBuild({
      name: "LayoutHero",
      signingKeyFingerprint: "00:fake",
      originDomain: "official.layouthero.test",
    });
    expect(result.identity).not.toBe("official");
    expect(result.reasons).toContain("unknown-signing-key");
  });

  it("shows the build identity line in the help drawer", () => {
    render(React.createElement(HelpDrawer, { isOpen: true, onClose: vi.fn() }), {
      wrapper: ({ children }) =>
        React.createElement(MemoryRouter, null, React.createElement("div", { style: { position: "relative" } }, children)),
    });
    const line = screen.getByTestId("help-build-identity");
    expect(line).toHaveTextContent("Kompilacja nieoficjalna");
    expect(line).toHaveTextContent("Tożsamość kompilacji");
  });
});
