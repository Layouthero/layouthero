// GO16 — product page: truthful content, link test, honest "no installer" state.

import * as React from "react";
import fs from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { pl } from "../i18n/pl.ts";
import { ProductPage } from "../routes/ProductPage";
import { WORKSPACE_ACTION_INVENTORY, inventorySummary } from "./workspaceFeatureMap";
import {
  CURRENT_INSTALLER,
  PRODUCT_BENEFITS,
  PRODUCT_PAGE_LINKS,
  REPOSITORY_URL,
  ROUTE_MATRIX_SNAPSHOT,
  SUPPORTED_SYSTEMS,
  SYSTEMS_SUMMARY_KEYS,
  resolveDownload,
  validatePageLinks,
  type InstallerCandidate,
} from "./productPage/content";

const REPO_ROOT = resolve(process.cwd(), "../..");
const repoPath = (rel: string) => resolve(REPO_ROOT, rel);
const read = (rel: string) => fs.readFileSync(repoPath(rel), "utf8");

function appRoutes(): string[] {
  return [...read("apps/web/src/App.tsx").matchAll(/<Route path="([^"*:][^"]*)"/g)].map((m) => m[1]!);
}

function renderPage(props: React.ComponentProps<typeof ProductPage> = {}) {
  return render(
    <MemoryRouter>
      <ProductPage {...props} />
    </MemoryRouter>,
  );
}

const VALID: InstallerCandidate = {
  url: "https://example.invalid/layouthero-0.0.0-rc.tar.gz",
  version: "0.0.0-rc",
  sha256: "a".repeat(64),
  sourceCommit: "b".repeat(40),
  rcGate: "OPEN",
  independentAcceptance: true,
};

describe("GO16 link test (evidence)", () => {
  it("every link goes to an existing app route or stays inside the project repository", () => {
    expect(appRoutes()).toContain("/product");
    expect(validatePageLinks(PRODUCT_PAGE_LINKS, appRoutes())).toEqual([]);
  });

  it("catches a link to a missing route and a link leaving the repository", () => {
    const bad = [
      ...PRODUCT_PAGE_LINKS,
      { id: "x1", kind: "internal" as const, href: "/no-such-page", label: "x", purpose: "docs" as const },
      { id: "x2", kind: "external" as const, href: "https://example.invalid/download", label: "x", purpose: "docs" as const },
      { id: "x3", kind: "external" as const, href: "http://github.com/layouthero/layouthero", label: "x", purpose: "docs" as const },
    ];
    const problems = validatePageLinks(bad, appRoutes());
    expect(problems.some((p) => p.startsWith("x1:"))).toBe(true);
    expect(problems.some((p) => p.startsWith("x2:"))).toBe(true);
    expect(problems.some((p) => p.startsWith("x3:"))).toBe(true);
  });

  it("every rendered anchor is a declared link or a section link, and external ones open safely", () => {
    renderPage();
    const declared = new Set(PRODUCT_PAGE_LINKS.map((l) => l.href));
    const page = screen.getByTestId("product-page");
    for (const a of Array.from(page.querySelectorAll("a"))) {
      const href = a.getAttribute("href")!;
      // The contents of the page lead to its own parts.
      if (href.startsWith("#")) {
        expect(page.querySelector(href), `no part ${href}`).not.toBeNull();
        continue;
      }
      expect(declared.has(href) || href === "/projects", `undeclared link ${href}`).toBe(true);
      if (href.startsWith("http")) {
        expect(a.getAttribute("rel")).toContain("noopener");
        expect(href.startsWith(REPOSITORY_URL)).toBe(true);
      }
    }
    for (const id of ["first-start", "starter-materials", "source", "bug-report", "security", "build-from-source", "license"]) {
      expect(screen.getByTestId(`product-link-${id}`).getAttribute("href")).toBe(
        PRODUCT_PAGE_LINKS.find((l) => l.id === id)!.href,
      );
    }
  });

  it("existing documents the page points to exist in the repository", () => {
    for (const rel of ["LICENSING.md", "SECURITY.md", ".github/ISSUE_TEMPLATE/bug_report.yml"]) {
      expect(fs.existsSync(repoPath(rel)), rel).toBe(true);
    }
    for (const system of SUPPORTED_SYSTEMS) {
      if (system.evidence) expect(fs.existsSync(repoPath(system.evidence)), system.evidence).toBe(true);
    }
  });
});

describe("GO16 truthful content", () => {
  it("lists exactly the GO07 active actions as working and the planned ones as not working", () => {
    renderPage();
    const available = within(screen.getByTestId("product-available-list")).getAllByRole("listitem");
    const planned = within(screen.getByTestId("product-planned-list")).getAllByRole("listitem");
    const summary = inventorySummary();
    expect(available).toHaveLength(summary.active);
    expect(planned).toHaveLength(summary.byRollout.planned);
    for (const item of planned) expect(item.textContent).toContain("nie działa");
    for (const item of available) expect(item.textContent).not.toContain("nie działa");
    for (const a of WORKSPACE_ACTION_INVENTORY.filter((x) => x.rollout === "planned")) {
      const owner = [...planned].find((li) => li.textContent?.includes(a.label));
      expect(owner, `planned action ${a.id} must be listed as not working`).toBeDefined();
    }
    expect(screen.getByTestId("product-feature-counts").textContent).toBe(`Działające lub eksperymentalne: ${summary.active}. Planowane: ${summary.byRollout.planned}.`);
  });

  it("route matrix numbers equal the committed GO14 matrix (no drift, no pass claimed)", () => {
    const matrix = JSON.parse(read("docs/production-plan/evidence/GO14/route-matrix.json"));
    expect(matrix.revision).toBe(ROUTE_MATRIX_SNAPSHOT.revision);
    expect(matrix.routes.summary).toEqual(ROUTE_MATRIX_SNAPSHOT.routes);
    renderPage();
    const technical = screen.getByText("Szczegóły techniczne").closest("details")!;
    expect(technical.open).toBe(false);
    expect(technical.textContent).toContain(`${ROUTE_MATRIX_SNAPSHOT.routes.pass} zaliczonych`);
    for (const system of SUPPORTED_SYSTEMS) if (system.evidence) expect(technical.textContent).toContain(system.evidence);
  });

  it("separates local work from services and shows no hosted promise as available", () => {
    renderPage();
    const local = screen.getByTestId("product-local");
    expect(within(local).getByRole("heading", { name: "Lokalnie" })).toBeInTheDocument();
    expect(within(local).getByRole("heading", { name: "Usługi" })).toBeInTheDocument();
    expect(local.textContent).toContain("nie ma synchronizacji");
  });

  it("shows no path of the repository outside the closed technical details (P2-B-06)", () => {
    renderPage();
    const page = screen.getByTestId("product-page");
    page.querySelectorAll("details").forEach((element) => element.remove());
    expect(page.textContent).not.toMatch(/docs\/|\.md\b|evidence|rewizja|wersja [0-9a-f]{8}/);
  });

  it("states code terms and the first session from real sources", () => {
    renderPage();
    expect(screen.getByTestId("product-code").textContent).toContain("AGPL-3.0-only");
    const steps = screen.getByTestId("product-session").querySelectorAll("li");
    expect(steps.length).toBe(5);
    expect(screen.getByTestId("product-session").textContent).toContain("Utwórz projekt z przykładu „Forma: pierwsze ćwiczenie”");
  });

  it("starts with what a person gets, and every benefit stands on working features", () => {
    renderPage();
    const parts = [...screen.getByTestId("product-page").querySelectorAll("section")].map((part) => part.dataset.testid);
    expect(parts[0]).toBe("product-benefits");
    expect(within(screen.getByTestId("product-benefits")).getAllByRole("heading", { level: 3 })).toHaveLength(PRODUCT_BENEFITS.length);
    const rollout = new Map(WORKSPACE_ACTION_INVENTORY.map((action) => [action.id as string, action.rollout]));
    for (const benefit of PRODUCT_BENEFITS) for (const id of benefit.actions) expect(rollout.get(id), `${benefit.id}: ${id}`).toBe("implemented");
    // The lists of states are there to open, not the first thing to read.
    for (const id of ["product-available-list", "system-desktop-safari"]) expect(screen.getByTestId(id).closest("details")!.open).toBe(false);
    expect(screen.getByTestId("product-systems-summary")).toHaveTextContent(/Safari, telefony i tablety Niesprawdzone/);
  });

  it("the short sentence about the systems names every row of its level and no row of another one", () => {
    const word = { "desktop-chromium": "Chrom", "desktop-firefox": "Firefox", "desktop-safari": "Safari", "phone-layout": "wąskim", "phone-device": "telefon", "native-apps": "Aplikacje" } as Record<string, string>;
    for (const system of SUPPORTED_SYSTEMS) {
      for (const [level, key] of Object.entries(SYSTEMS_SUMMARY_KEYS)) {
        expect(pl[key].includes(word[system.id]!), `${system.id} in ${level}`).toBe(system.level === level);
      }
    }
  });

  it("the title is the promise, and the words about AI hold with a connected model too", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Projektuj strony i aplikacje na swoim komputerze");
    const local = screen.getByTestId("product-local");
    expect(local).toHaveTextContent("Bez podłączonego modelu niczego nie wysyła.");
    expect(local).not.toHaveTextContent("nie wysyła danych do dostawcy");
  });

  it("never marks an unverified system as verified", () => {
    for (const s of SUPPORTED_SYSTEMS) {
      if (s.level === "verified") expect(s.evidence, s.id).not.toBeNull();
    }
    renderPage();
    expect(screen.getByTestId("system-desktop-safari").getAttribute("data-level")).toBe("untested");
    expect(screen.getByTestId("system-native-apps").getAttribute("data-level")).toBe("unavailable");
    expect(screen.getByTestId("system-phone-device").getAttribute("data-level")).toBe("untested");
  });
});

describe("GO16 negative test: no ready installer", () => {
  it("the current state has no installer and the page says so honestly, offering the source build", () => {
    expect(CURRENT_INSTALLER).toBeNull();
    renderPage();
    const box = screen.getByTestId("product-no-installer");
    expect(box.textContent).toContain("Brak gotowego instalatora");
    expect(screen.queryByTestId("product-installer")).toBeNull();
    expect(screen.queryByTestId("product-installer-link")).toBeNull();
    expect(screen.queryByRole("link", { name: /pobierz instalator/i })).toBeNull();
    expect(box.textContent).toContain("pnpm install --frozen-lockfile");
    expect(screen.getByTestId("product-status").textContent).toContain("pre-alpha");
  });

  it("an incomplete candidate (no hash, open gate blocked, no tester) never becomes a download", () => {
    for (const patch of [
      { sha256: "" },
      { sha256: "zz" },
      { sourceCommit: "abc" },
      { rcGate: "BLOCKED" as const },
      { independentAcceptance: false },
      { url: "http://insecure.invalid/x" },
    ]) {
      const state = resolveDownload({ ...VALID, ...patch });
      expect(state.kind, JSON.stringify(patch)).toBe("none");
      renderPage({ download: state });
      expect(screen.queryByTestId("product-installer-link")).toBeNull();
      expect(screen.getByTestId("product-no-installer").textContent).toContain("nie jest gotowy do dystrybucji");
      document.body.innerHTML = "";
    }
  });

  it("a fully verified candidate shows the link together with hash and source commit", () => {
    renderPage({ download: resolveDownload(VALID) });
    expect(screen.getByTestId("product-installer-link").getAttribute("href")).toBe(VALID.url);
    expect(screen.getByTestId("product-installer").textContent).toContain(VALID.sha256);
    expect(screen.getByTestId("product-installer").textContent).toContain(VALID.sourceCommit);
    expect(screen.queryByTestId("product-no-installer")).toBeNull();
  });
});
