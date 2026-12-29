import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, renderHook, act } from "@testing-library/react";
import { DocumentStore } from "@layouthero/core";
import { describeSelectionBlock } from "../canvas/selection.ts";
import { validatePageName } from "../canvas/pageCommand.ts";
import { validateRenameOptions } from "../canvas/rename.ts";
import { buildEditorCommands, type EditorCommandActions } from "../editor/commands.ts";
import { labelForOperations, nameRevision, planRestore } from "../editor/history.ts";
import { useEditorSession } from "../editor/useEditorSession.ts";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { storageEstimateText } from "../storage/storageEstimate.ts";
import { TUTORIAL_STEPS } from "../tutorial.ts";
import { en, pl, resetLocaleCacheForTests, setLocale, stateLabel } from "./index.ts";

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetLocaleCacheForTests();
});

const document0 = instantiateStarterKit("kit-saas", "i18n-ts");
const page = document0.manifest.pages[0]!;
const first = page.nodes[0]!;

describe("stage 4: messages from .ts files follow the locale", () => {
  it("describeSelectionBlock", () => {
    expect(describeSelectionBlock(page, first.id.value, "locked")).toBe(`Warstwa ${first.name} jest zablokowana.`);
    setLocale("en");
    expect(describeSelectionBlock(page, first.id.value, "hidden-ancestor")).toBe(
      `${first.name} is inside a hidden layer.`,
    );
    expect(describeSelectionBlock(page, "nope", "missing", "pl")).toBe("Warstwy nope nie ma na tej stronie.");
  });

  it("storageEstimateText and byte formatting", () => {
    const snapshot = { status: "available", usageBytes: 1.5 * 1024 * 1024 * 1024, quotaBytes: 4 * 1024 ** 3 } as const;
    expect(storageEstimateText(snapshot)).toBe("Szacowane użycie magazynu: 1,5 GB z 4 GB (38%).");
    expect(storageEstimateText(snapshot, "en")).toBe("Estimated storage usage: 1.5 GB of 4 GB (38%).");
    setLocale("en");
    expect(storageEstimateText({ status: "unavailable" })).toBe(
      "Estimated storage usage is not available in this browser.",
    );
  });

  it("editor command labels and unavailable reasons", () => {
    const noop = () => undefined;
    const actions = new Proxy({}, { get: () => noop }) as unknown as EditorCommandActions;
    const ctx = {
      canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false,
      selectionCount: 0, canvasReady: true, tool: "select" as const,
    };
    const undo = (list: ReturnType<typeof buildEditorCommands>) => list.find((c) => c.id === "undo")!;
    expect(undo(buildEditorCommands(ctx, actions)).label).toBe("Cofnij");
    expect(undo(buildEditorCommands(ctx, actions)).unavailableReason).toBe("Nie ma nic do cofnięcia.");
    setLocale("en");
    const built = buildEditorCommands({ ...ctx, canEdit: false }, actions);
    expect(undo(built).label).toBe("Undo");
    expect(undo(built).unavailableReason).toBe("Editing is not connected to a document.");
    expect(buildEditorCommands(ctx, actions).find((c) => c.id === "pen")!.label).toBe("Pen");
  });

  it("history labels, name validation and restore planning", () => {
    expect(labelForOperations([{ kind: "CreatePage" }, { kind: "CreatePage" }])).toBe("Nowa strona (+1)");
    expect(labelForOperations([])).toBe("Pusta zmiana");
    // A changed link of the prototype is one change, not something removed.
    expect(labelForOperations([{ kind: "DeletePrototypeLink" }, { kind: "CreatePrototypeLink" }])).toBe("Zmiana łącza prototypu");
    setLocale("en");
    expect(labelForOperations([{ kind: "CreatePage" }])).toBe("New page");
    expect(labelForOperations([])).toBe("Empty change");
    expect(nameRevision([], 1, "  ")).toEqual({ ok: false, message: "The point name cannot be empty." });
    expect(planRestore({ currentRevision: 1, selected: null, availableRevisions: [] })).toEqual({
      ok: false,
      message: "Select a history point to restore.",
    });
  });

  it("command validator messages", () => {
    expect(validatePageName(" ")).toEqual({ ok: false, message: "Nazwa strony nie może być pusta." });
    setLocale("en");
    expect(validatePageName(" ")).toEqual({ ok: false, message: "The page name cannot be empty." });
    expect(validateRenameOptions({ pattern: "Layer", startIndex: 1, padding: 0 })).toBe("Pattern must contain {n}.");
    expect(validatePageName("x".repeat(500))).toMatchObject({ ok: false });
  });

  it("tutorial steps are catalog keys present in both locales", () => {
    for (const step of TUTORIAL_STEPS) {
      for (const key of [step.titleKey, step.bodyKey]) {
        expect(pl[key]).toBeTruthy();
        expect(en[key]).toBeTruthy();
      }
    }
  });

  it("stateLabel translates known machine values and keeps unknown ones", () => {
    expect(stateLabel("pl", "moderation.stateLabel", "hidden")).toBe("ukryty");
    expect(stateLabel("en", "moderation.stateLabel", "hidden")).toBe("hidden");
    expect(stateLabel("pl", "review.status", "draft")).toBe("szkic");
    expect(stateLabel("en", "review.status", "draft")).toBe("draft");
    expect(stateLabel("en", "review.runStatus", "WEIRD_CODE")).toBe("WEIRD_CODE");
  });

  it("useEditorSession notices use the active locale", () => {
    const store = new DocumentStore({ document: instantiateStarterKit("kit-saas", "i18n-hook") });
    const session = {
      getState: () => null,
      getNamedPoints: () => [],
      subscribe: () => () => undefined,
      save: async () => undefined,
    } as never;
    const { result } = renderHook(() => useEditorSession(store, session, () => undefined));
    act(() => result.current.save());
    expect(result.current.notice).toBe("Nie ma niezapisanych zmian.");
    setLocale("en");
    act(() => result.current.save());
    expect(result.current.notice).toBe("There are no unsaved changes.");
    expect(result.current.nameCheckpoint("   ")).toBe("The point name cannot be empty.");
    act(() => result.current.undo());
    expect(result.current.notice ?? result.current.conflict).toBeTruthy();
  });
});
