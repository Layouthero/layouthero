// SE02 — visible source link: label, keyboard focus, deployment override.
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SourceLink, sourceOfferUrl } from "./SourceLink";

describe("SourceLink (SE02)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("renders a labeled, focusable link to the public repository by default", () => {
    render(<SourceLink />);
    const link = screen.getByRole("link", { name: /Kod źródłowy \(AGPL-3.0-only\)/i });
    expect(link).toHaveAttribute("href", "https://github.com/layouthero/layouthero");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    link.focus();
    expect(document.activeElement).toBe(link);
  });

  it("uses the deployment's exact source offer URL when configured", () => {
    vi.stubEnv("VITE_SOURCE_OFFER_URL", "https://github.com/layouthero/layouthero/tree/65236f3");
    expect(sourceOfferUrl()).toBe("https://github.com/layouthero/layouthero/tree/65236f3");
    render(<SourceLink />);
    expect(screen.getByRole("link", { name: /Kod źródłowy/i })).toHaveAttribute(
      "href",
      "https://github.com/layouthero/layouthero/tree/65236f3",
    );
  });

  it("ignores non-https override values", () => {
    vi.stubEnv("VITE_SOURCE_OFFER_URL", "javascript:alert(1)");
    expect(sourceOfferUrl()).toBe("https://github.com/layouthero/layouthero");
  });
});

describe("NoticesLink (SE01)", () => {
  it("links the generated third-party notices from Help, opening a new tab, in pl and with a real en text", async () => {
    const { NoticesLink, noticesUrl } = await import("./NoticesLink");
    const { render, screen } = await import("@testing-library/react");
    const { pl } = await import("../i18n/pl.ts");
    const { en } = await import("../i18n/en.ts");
    render(<NoticesLink />);
    const link = screen.getByTestId("help-notices-link");
    expect(link.getAttribute("href")).toBe(noticesUrl());
    expect(noticesUrl()).toMatch(/THIRD-PARTY-NOTICES\.txt$/);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.textContent).toBe(pl["help.noticesLink"]);
    expect(en["help.noticesLink"]).not.toBe(pl["help.noticesLink"]);
  });
});
