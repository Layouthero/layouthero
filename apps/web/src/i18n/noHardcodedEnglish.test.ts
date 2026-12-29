// Batch H item 1: user-visible text goes through the i18n catalog (Polish). This is a lint-style test:
// it fails when a notice or error sink receives hard-coded English text, or the raw message of a thrown
// exception (always developer English). Document-command and storage errors are localized at the UI
// boundary (`localizeCommandResult`, `storageErrorMessage`); the tests below prove every code is mapped.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "@layouthero/core";
import { pl } from "./pl.ts";
import { en } from "./en.ts";
import { commandErrorText, localizeCommandResult, proposalErrorText } from "./commandErrors.ts";
import { storageErrorMessage } from "./storageErrors.ts";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { DocumentStore, CommandError, parseId } from "@layouthero/core";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "test" || entry.name === "__tests__" || entry.name === "node_modules") continue;
      sourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|browser\.test|wasm\.test|ui\.test)\.|\.d\.ts$|fixture|harness|\.entry\.ts$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

// Sinks: every notice, status, alert and error setter of the UI.
const SINK = /\b(notify|report|reportError|setNotice|setError|setStatus|setApplyError|setConflict)\??\.?\(/g;
const ENGLISH_WORD =
  /\b(the|failed|failure|cannot|can't|invalid|missing|unable|requires?|exported|imported|import|export|error|not found|is not|could not|must be|unsupported|expected|already)\b/i;
const POLISH_DIACRITIC = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;

function balancedArgument(text: string, open: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return text.slice(open + 1);
}

/** String and template literal texts in an argument, skipping the arguments of t()/tr()/translateNow(). */
function literalTexts(arg: string): string[] {
  const stripped = arg.replace(/\b(?:translateNow|tr|t)\((?:[^()]|\([^()]*\))*\)/g, "i18n()");
  const found: string[] = [];
  for (const m of stripped.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1/g)) found.push(m[2]!);
  return found;
}

interface Violation {
  file: string;
  line: number;
  text: string;
}

function findViolations(): Violation[] {
  const violations: Violation[] = [];
  for (const file of sourceFiles(SRC)) {
    const rel = path.relative(SRC, file);
    // Developer tooling, not product UI.
    if (/^(product\/routeAcceptance|a11y\/scanner|i18n\/(en|pl)\.ts)/.test(rel)) continue;
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(SINK)) {
      const open = match.index! + match[0].length - 1;
      // `detail:` is the developer text for a closed technical disclosure: allowed there, nowhere else.
      const arg = balancedArgument(text, open).replace(/\bdetail:\s*[^,}]+/g, "detail: DETAIL");
      const line = text.slice(0, match.index).split("\n").length;
      const literals = literalTexts(arg);
      const english = literals.some((lit) => /[A-Za-z]{3,} [A-Za-z]{2,}/.test(lit) && !POLISH_DIACRITIC.test(lit) && ENGLISH_WORD.test(lit));
      // The raw message of a thrown value is developer English.
      const rawThrown = /\b(?:cause|err|error|e)\s+instanceof\s+Error\s*\?\s*\w+\.message|\b(?:cause|err)\.message\b|String\((?:cause|err|error)\)/.test(arg);
      if (english || rawThrown) violations.push({ file: rel, line, text: arg.trim().slice(0, 120) });
    }
  }
  return violations;
}

describe("H1 no hard-coded English in notice and error paths", () => {
  it("no notice/error sink receives English literals or the raw message of a thrown value", () => {
    expect(findViolations().map((v) => `${v.file}:${v.line}: ${v.text}`)).toEqual([]);
  });

  it("the scanner itself recognises English sinks (it fails on the old Design.tsx messages)", () => {
    const sample = 'editor?.notify?.(`Import failed: ${x}`); report(error instanceof Error ? error.message : String(error));';
    const hits = [...sample.matchAll(SINK)].map((m) => balancedArgument(sample, m.index! + m[0].length - 1));
    expect(literalTexts(hits[0]!).some((lit) => ENGLISH_WORD.test(lit))).toBe(true);
    expect(/instanceof\s+Error\s*\?\s*\w+\.message/.test(hits[1]!)).toBe(true);
  });
});

describe("H1 error codes reach the user in Polish", () => {
  const ASCII_ENGLISH = /^[\x20-\x7e]+$/;

  it("every document command error code has a Polish message", () => {
    for (const code of Object.values(ERROR_CODES)) {
      const text = commandErrorText({ code });
      expect(text, code).not.toMatch(/^cmdErr\./);
      expect(text.length, code).toBeGreaterThan(8);
      expect(ASCII_ENGLISH.test(text) && ENGLISH_WORD.test(text), code).toBe(false);
    }
    expect(commandErrorText({ code: "SOMETHING_NEW" })).toBe(pl["cmdErr.unknown"]);
  });

  it("every proposal error code has a Polish message", () => {
    for (const code of [
      "EMPTY_OPERATIONS",
      "OPERATIONS_EXCEED_LIMIT",
      "INVALID_OPERATION",
      "PROPOSAL_NOT_FOUND",
      "PROPOSAL_ALREADY_APPLIED",
      "PROPOSAL_NOT_DRAFT",
      "PROPOSAL_NOT_APPLIED",
      "STALE_CONFLICT",
    ]) {
      expect(proposalErrorText({ code }), code).not.toMatch(/^propErr\./);
    }
  });

  it("every storage error code maps to a Polish message", () => {
    for (const code of [
      "VALIDATION",
      "NOT_FOUND",
      "REVISION_CONFLICT",
      "TAB_CONFLICT",
      "UNSAVED_CHANGES",
      "QUOTA_EXCEEDED",
      "INDEXEDDB_UNAVAILABLE",
      "DB_BLOCKED",
      "CORRUPTED_DATA",
      "TRANSACTION_ABORTED",
      "IO_FAILURE",
      "SECURITY_VIOLATION",
      "UNSUPPORTED_NEWER_FORMAT",
    ]) {
      expect(storageErrorMessage({ code }), code).toMatch(POLISH_DIACRITIC);
    }
  });

  it("the canvas command boundary returns the Polish text and keeps the developer text in details", () => {
    const store = new DocumentStore({
      document: {
        manifest: {
          format_version: 1,
          document_id: parseId("doc"),
          project_id: parseId("proj"),
          title: "T",
          created_at: "2026-12-19T12:00:00.000Z",
          updated_at: "2026-12-19T12:00:00.000Z",
          pages: [{ id: parseId("p1"), name: "P", nodes: [], ordered_root_ids: [] }],
          active_branch: null,
          revision: 1,
        },
        tokens: [],
        components: [],
      } as never,
    });
    const stale = applyCanvasCommand(store, { expected_revision: 99, operations: [] });
    expect(stale.ok).toBe(false);
    if (stale.ok) return;
    expect(stale.error).toBeInstanceOf(CommandError);
    expect(stale.error.code).toBe("REVISION_CONFLICT");
    expect(stale.error.message).toBe(pl["cmdErr.REVISION_CONFLICT"]);
    expect(String((stale.error.details as { developerMessage?: string }).developerMessage)).toMatch(/[Rr]evision|expected/);
    const raw = localizeCommandResult({ ok: false, error: new CommandError("LOCKED", "Node a is locked") });
    expect(raw.ok === false && raw.error.message).toBe(pl["cmdErr.LOCKED"]);
  });

  it("a refusal to take a mask or a part of a shape away names both layers", () => {
    const said = (as: string) => {
      const result = localizeCommandResult({ ok: false, error: new CommandError("VALIDATION", "Layer 'A' is in use", { id: "a", kind: "layer-in-use", as, name: "A", by: "B" }) });
      return result.ok === false && result.error.message;
    };
    expect(said("mask")).toBe(pl["cmdErr.layerIsMask"].replace("{name}", "A").replace("{by}", "B"));
    expect(said("part")).toBe(pl["cmdErr.layerIsPart"].replace("{name}", "A").replace("{by}", "B"));
  });

  it("a component-named refusal is localized with its names, not the English core sentence", () => {
    const raw = localizeCommandResult({
      ok: false,
      error: new CommandError("VALIDATION", "Component 'Star' is named by the property 'Mark' of component 'Call to action'", { id: "star", place: "Call to action · Mark", kind: "component-named", component: "Star" }),
    });
    expect(raw.ok === false && raw.error.message).toBe(pl["cmdErr.componentNamed"].replace("{component}", "Star").replace("{place}", "Call to action · Mark"));
    const inside = localizeCommandResult({
      ok: false,
      error: new CommandError("VALIDATION", "Component 'Button' is used inside component 'Card'", { id: "button", place: "Card", kind: "component-inside", component: "Button" }),
    });
    expect(inside.ok === false && inside.error.message).toContain("Card");
  });

  it("new keys exist in both catalogs, English catalog marked TODO(en) in source", () => {
    for (const key of ["cmdErr.LOCKED", "design.import.archiveInvalid", "design.export.done", "propErr.STALE_CONFLICT"]) {
      expect(pl[key as keyof typeof pl], key).toBeTruthy();
      expect(en[key as keyof typeof en], key).toBeTruthy();
    }
  });
});
