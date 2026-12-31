// V5-F11: what the commands of "smart selection" do in the editor: choose the layers, and say what was chosen,
// what was left out and what stands on other pages.

import * as React from "react";
import { shownPage } from "./drawnRange.ts";
import { screenCounterparts, type Document, type Page } from "@layouthero/core";
import type { EditorCommand } from "../editor/commands.ts";
import { SELECTION_COMMANDS, type SelectionCommandId } from "../editor/selectionCommands.ts";
import { pluralLayers, useI18n, type MessageKey } from "../i18n/index.ts";
import { splitChangeable, withLeftOut } from "./changeable.ts";
import { countSame, findSame, hasInstances, moveSelection, pageColors, sameValues, type SameKind, type SameValue, type SelectBy, type SelectionMove } from "./smartSelect.ts";

/** More layers on the other pages than this are counted after the selection is shown, not before. */
const COUNT_AT_ONCE = 5_000;

const MOVES: Partial<Record<SelectionCommandId, SelectionMove>> = {
  "select-parent": "parent",
  "select-children": "children",
  "select-siblings": "siblings",
  "select-next": "next",
  "select-previous": "previous",
  "select-invert": "invert",
};
const SAME: Partial<Record<SelectionCommandId, Extract<SameKind, "fill" | "stroke" | "font" | "component">>> = {
  "select-same-fill": "fill",
  "select-same-stroke": "stroke",
  "select-same-font": "font",
  "select-same-component": "component",
};

/** The commands of the list "Select…" of a menu; the siblings' neighbors are steps of the keyboard and not in it. */
const IN_MENU: ReadonlySet<SelectionCommandId> = new Set([
  "select-parent", "select-children", "select-siblings", "select-invert", "select-matching",
  "select-same-fill", "select-same-stroke", "select-same-font", "select-same-component",
]);

export interface SelectionMenuEntry {
  id: string;
  label: string;
  /** The key as it is written; absent for a color or token. */
  key?: string | null;
  run: () => void;
}

export interface SmartSelection {
  /** The entries of "Select…" for what is chosen now. Reads the chosen layers: ask only when the list opens. */
  menu: () => SelectionMenuEntry[];
  run: (id: SelectionCommandId) => void;
  /** Why the "same" commands have nothing to do, and matching. Reads the chosen layers: ask only when a list is open. */
  unavailable: () => Partial<Record<SelectionCommandId, MessageKey>>;
  /** One command per color and token of the chosen layers, or per color of the page with nothing chosen. */
  choices: () => EditorCommand[];
  /** "Matching layers: 6 of 8 screens.", while the selection it speaks of stands. */
  note: string | null;
  selectUsingToken: (tokenId: string) => void;
}

export interface SmartSelectionOptions {
  /** The document with the values of its tokens written in. */
  document: Document | null | undefined;
  pageId: string | null | undefined;
  selection: readonly string[];
  setSelection: (ids: string[]) => void;
  notify: (message: string) => void;
  /** Brings the chosen layer into view after a step to a neighbor. */
  reveal?: () => void;
  /** What "Show only selection" does not show: no search chooses it, and a search counts it. */
  hidden?: ReadonlySet<string> | null;
}

export function useSmartSelection(options: SmartSelectionOptions): SmartSelection {
  const { t, locale } = useI18n();
  const latest = React.useRef(options);
  latest.current = options;
  const [note, setNote] = React.useState<{ pageId: string; key: string; text: string } | null>(null);
  const { pageId, selection } = options;

  const current = () => {
    const { document, pageId, selection } = latest.current;
    const page = document?.manifest.pages.find((item) => item.id.value === pageId);
    // Every answer here is about what the canvas shows, so the page is read as it is shown.
    return document && page ? { document, page: shownPage(document, page), selection } : null;
  };
  /** The layers of `ids` that are shown, and what to say about the others. */
  const shownPart = (ids: readonly string[]): { ids: string[]; outside: string } => {
    const hidden = latest.current.hidden;
    const shown = hidden ? ids.filter((id) => !hidden.has(id)) : [...ids];
    const count = ids.length - shown.length;
    return { ids: shown, outside: count > 0 ? ` ${t("select.outsideFocus", { layers: pluralLayers(count, locale) })}` : "" };
  };
  const choose = (ids: string[], message: string) => {
    latest.current.setSelection(ids);
    latest.current.notify(message);
  };

  const select = (by: SelectBy) => {
    const now = current();
    if (!now) return;
    const { document, page } = now;
    const found = findSame(document, page, by);
    const others = document.manifest.pages.filter((item) => item !== page);
    const { ids, outside } = shownPart(found.ids);
    let message = ids.length > 0 ? t("select.done", { layers: pluralLayers(ids.length, locale) }) : t("select.noMatch");
    message = withLeftOut(locale, message, found.leftOut) + outside;
    if (found.opacitiesDiffer) message += ` ${t("select.opacities")}`;
    if (by.kind !== "component" && by.kind !== "token" && hasInstances(page)) message += ` ${t("select.instances")}`;
    const onOthers = (): string => {
      const count = others.length > 0 ? countSame(document, others, by) : 0;
      return count > 0 ? ` ${t("select.otherPages", { layers: pluralLayers(count, locale) })}` : "";
    };
    const later = others.reduce((sum, item) => sum + item.nodes.length, 0) > COUNT_AT_ONCE;
    if (ids.length > 0) latest.current.setSelection(ids);
    latest.current.notify(later ? message : message + onOthers());
    if (later) {
      setTimeout(() => {
        const more = onOthers();
        if (more) latest.current.notify(message + more);
      }, 0);
    }
  };

  const matching = () => {
    const now = current();
    if (!now) return;
    const { page, selection } = now;
    const found = screenCounterparts(page, selection);
    if (found.screens === 0) return latest.current.notify(t("select.needsScreen"));
    // With counterparts in several screens all chosen already, the answer is the same as the first time.
    if (found.screens === 1 && found.ids.length === new Set(selection).size) return latest.current.notify(t("select.noCounterpart"));
    const split = splitChangeable(page, found.ids);
    const { ids, outside } = shownPart(split.ids);
    const text = withLeftOut(locale, t("select.screens", { found: found.screens, total: found.total }), split.leftOut.length) + outside;
    if (ids.length === 0) return latest.current.notify(text);
    setNote({ pageId: page.id.value, key: ids.join(" "), text });
    choose(ids, text);
  };

  const move = (step: SelectionMove) => {
    const now = current();
    if (!now) return;
    const moved = moveSelection(now.page, now.selection, step, latest.current.hidden ?? undefined);
    if (moved.ids.length === 0) return latest.current.notify(withLeftOut(locale, t("select.noOther"), moved.leftOut));
    choose(moved.ids, withLeftOut(locale, t("select.done", { layers: named(now.page, moved.ids) }), moved.leftOut));
    if (step === "next" || step === "previous") window.requestAnimationFrame(() => latest.current.reveal?.());
  };
  const named = (page: Page, ids: readonly string[]): string =>
    ids.length === 1 ? (page.nodes.find((node) => node.id.value === ids[0])?.name ?? pluralLayers(1, locale)) : pluralLayers(ids.length, locale);

  const same = (kind: SameKind): SameValue | undefined => {
    const now = current();
    return now ? sameValues(now.document, now.page, now.selection).find((value) => value.kind === kind) : undefined;
  };

  const run = (id: SelectionCommandId) => {
    const step = MOVES[id];
    if (step) return move(step);
    if (id === "select-matching") return matching();
    const kind = SAME[id]!;
    const value = same(kind);
    if (!value) return latest.current.notify(t(`select.none.${kind}`));
    select(value);
  };

  const unavailable = (): Partial<Record<SelectionCommandId, MessageKey>> => {
    const now = current();
    if (!now || now.selection.length === 0) return {};
    const shared = new Set(sameValues(now.document, now.page, now.selection).map((value) => value.kind));
    const reasons: Partial<Record<SelectionCommandId, MessageKey>> = {};
    for (const [id, kind] of Object.entries(SAME)) if (!shared.has(kind)) reasons[id as SelectionCommandId] = `select.none.${kind}`;
    return reasons;
  };

  const choices = (): EditorCommand[] => {
    const now = current();
    if (!now) return [];
    const values = now.selection.length === 0 ? pageColors(now.document, now.page) : sameValues(now.document, now.page, now.selection);
    return values
      .filter((value) => value.kind === "color" || value.kind === "token")
      .filter((value, index, all) => all.slice(0, index).filter((other) => other.kind === value.kind).length < 8)
      .map((value) => ({
        id: `select-same-${value.kind}:${value.key}`,
        label: value.kind === "color" ? t("select.color", { color: value.label! }) : t("select.token", { name: value.label! }),
        keywords: value.kind === "color" ? "same color similar zaznacz" : "same token variable similar zaznacz",
        shortcut: null,
        defaultShortcut: null,
        available: true,
        unavailableReason: null,
        shortcutConflict: false,
        repeatable: false,
        rebindable: false,
        run: () => select(value),
      }));
  };

  const menu = (): SelectionMenuEntry[] => {
    const reasons = unavailable();
    const chosen = latest.current.selection.length > 0;
    const commands = SELECTION_COMMANDS.filter((spec) => IN_MENU.has(spec.id) && !reasons[spec.id] && (chosen || !spec.needsSelection));
    return [
      ...commands.map((spec) => ({ id: spec.id, label: t(spec.label), key: spec.keyHint ?? spec.shortcut, run: () => run(spec.id) })),
      ...choices().map((command) => ({ id: command.id, label: command.label, run: command.run })),
    ];
  };

  return {
    menu,
    run,
    unavailable,
    choices,
    note: note && note.pageId === pageId && note.key === selection.join(" ") ? note.text : null,
    selectUsingToken: (tokenId) => select({ kind: "token", key: tokenId }),
  };
}

export const SmartSelectionContext = React.createContext<
  (Pick<SmartSelection, "note" | "selectUsingToken" | "menu"> & { showOnly?: { on: boolean; toggle: () => void } }) | null
>(null);
