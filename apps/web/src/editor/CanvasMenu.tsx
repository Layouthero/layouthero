import * as React from "react";
import type { ApplyResult, CommandResult, Document, PreviewResult } from "@layouthero/core";
import type { SelectionMenuEntry } from "../canvas/useSmartSelection.ts";
import { ContextMenu, type MenuItem } from "../components/Menu.tsx";
import { translateNow, useI18n, type MessageKey } from "../i18n/index.ts";
import { localizeCommandResult } from "../i18n/commandErrors.ts";
import type { CanvasBatch } from "../canvas/types.ts";
import { countDetachInstances, detachBatch, detachLockedReason, detachTargets, DetachDialog, hasNestedInstance, needsDetachConfirm } from "../canvas/detachMenu.tsx";
import { CommandIcon } from "./commandIcons.tsx";
import { formatShortcut, type EditorCommand } from "./commands.ts";

export type OpenCanvasMenu = (at: { x: number; y: number }) => void;

/**
 * The commands of the menu, in their groups. A command that cannot run is left out, and so is an empty group. The one
 * that takes layers away stands alone at the end, where no other is pressed by mistake.
 */
const GROUPS: ReadonlyArray<readonly string[]> = [
  ["cut", "copy", "paste", "paste-in-place", "duplicate", "paste-replace", "paste-style-parts"],
  ["copy-png", "copy-svg", "export-picture"],
  ["copy-style", "paste-style", "swap-paint"],
  ["select-all", "select-menu", "fit-selection", "show-only", "fit-page"],
  ["stack-front", "stack-forward", "stack-backward", "stack-back"],
  ["group", "ungroup", "frame-selection", "auto-layout", "path-join", "outline-stroke", "flatten", "create-component", "update-component", "edit-component", "mask-make", "mask-release"],
  ["bool-union", "bool-subtract", "bool-intersect", "bool-xor", "bool-release"],
  ["batch-rename", "move-to-page", "toggle-visible", "toggle-locked"],
  ["delete"],
];
/** What the page itself can do while no layer is selected. */
const PAGE_COMMANDS = new Set(["paste", "paste-in-place", "select-all", "select-menu", "show-only", "fit-page"]);
/** For one layer there is the field with its name. */
const FOR_SEVERAL = new Set(["batch-rename"]);
/** These are about the page, not about the layers under the menu. */
const NOT_FOR_LAYERS = new Set(["fit-page", "select-all", "paste-in-place"]);

/**
 * On a phone the commands known by their sign stand four in a row and short pairs in two, so the whole menu is in sight.
 * The two copies are signs as well: they share one row with the export. So do the styles with the swap of paints, and
 * the selection with "Show only": a list that grows must not push Delete out of sight. The four ways to join shapes
 * share a row under their short names.
 */
const SPANS: Readonly<Record<string, 1 | 2>> = Object.fromEntries([
  ...["cut", "copy", "paste", "duplicate", "copy-png", "copy-svg", "copy-style", "paste-style", "select-menu", "fit-selection", "stack-front", "stack-forward", "stack-backward", "stack-back", "bool-union", "bool-subtract", "bool-intersect", "bool-xor", "group", "ungroup", "frame-selection", "auto-layout", "path-join", "outline-stroke", "flatten", "create-component", "mask-make", "batch-rename", "move-to-page", "toggle-visible", "toggle-locked"].map((id) => [id, 1]),
  ...["paste-replace", "paste-style-parts", "export-picture", "swap-paint", "show-only", "update-component", "edit-component"].map((id) => [id, 2]),
]);

/** What is under the sign where the whole name is too long for a quarter of the row. */
const SHORT: Readonly<Record<string, MessageKey>> = {
  duplicate: "surface.short.duplicate",
  "copy-png": "menu.short.copyPng",
  "copy-svg": "menu.short.copySvg",
  "fit-selection": "menu.short.fitSelection",
  "stack-front": "menu.short.front",
  "stack-back": "menu.short.back",
  group: "menu.short.group",
  "frame-selection": "menu.short.frame",
  "auto-layout": "menu.short.autoLayout",
  "create-component": "menu.short.component",
  "batch-rename": "surface.short.rename",
  "mask-make": "surface.short.mask",
  "bool-union": "surface.short.union",
  "bool-subtract": "surface.short.subtract",
  "bool-intersect": "surface.short.intersect",
  "bool-xor": "surface.short.exclude",
  "path-join": "surface.short.pathJoin",
  "outline-stroke": "surface.short.outlineStroke",
  flatten: "surface.short.flatten",
};

export function canvasMenuItems(commands: readonly EditorCommand[], selected: number, replaceLabel?: () => string | null): MenuItem[] {
  const byId = new Map(commands.map((command) => [command.id, command]));
  return GROUPS.flatMap((group) =>
    group
      .flatMap((id) => byId.get(id) ?? [])
      .filter((command) => (command.available || command.settled) && (selected > 1 || !FOR_SEVERAL.has(command.id)) && (selected > 0 ? !NOT_FOR_LAYERS.has(command.id) : PAGE_COMMANDS.has(command.id)))
      .map((command, index): MenuItem => ({
        id: command.id,
        // It says what goes before it is pressed.
        label: (command.id === "paste-replace" && replaceLabel?.()) || command.label,
        icon: <CommandIcon id={command.id} />,
        shortcut: formatShortcut(command.shortcut ?? command.keyHint ?? null),
        onSelect: command.run,
        danger: command.id === "delete",
        disabled: !command.available,
        separatorBefore: index === 0,
        // Without a selection there are three or four commands: each has its row.
        span: selected > 0 ? SPANS[command.id] : undefined,
        shortLabel: SHORT[command.id] ? translateNow(SHORT[command.id]!) : undefined,
        testId: `canvas-menu-${command.id}`,
      })),
  ).map((item, index) => (index === 0 ? { ...item, separatorBefore: false } : item));
}

/** P2-B-02: the menu of the canvas, with the commands of the registry: a right click, Shift+F10 or the menu key. */
export function CanvasMenu({ opener, commands, selected, focusCanvas, selectionMenu, replaceLabel, detach }: {
  opener: React.RefObject<OpenCanvasMenu | null>;
  commands: readonly EditorCommand[];
  selected: number;
  focusCanvas: () => void;
  detach?: {
    document: Document;
    pageId: string;
    selection: readonly string[];
    onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
    onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
    onStatus?: (message: string, level?: "info" | "error") => void;
  };
  /** V5-F11: the list that "Select…" swaps in at the same place. */
  selectionMenu?: () => readonly SelectionMenuEntry[];
  /** V5-F11: "Replace 1 layer (12 inside, 2 links)". */
  replaceLabel?: () => string | null;
}): React.ReactNode {
  const { t } = useI18n();
  const [anchor, setAnchor] = React.useState<{ x: number; y: number; select?: boolean } | null>(null);
  const [detachAsk, setDetachAsk] = React.useState<{ deep: boolean; count: number; ids: readonly string[] } | null>(null);
  React.useEffect(() => {
    opener.current = setAnchor;
    return () => {
      opener.current = null;
    };
  }, [opener]);
  const applyDetach = React.useCallback(
    (ids: readonly string[], deep: boolean) => {
      if (!detach) return;
      const built = detachBatch(detach.document, detach.pageId, ids, deep);
      if (built.operations.length === 0) return;
      if (detach.onPreview) {
        const preview = detach.onPreview(built);
        if (!preview.ok) {
          const localized = localizeCommandResult(preview);
          if (!localized.ok) detach.onStatus?.(localized.error.message, "error");
          return;
        }
      }
      const localized = localizeCommandResult(detach.onCommand(built));
      if (!localized.ok) detach.onStatus?.(localized.error.message, "error");
      else detach.onStatus?.(t("instInsp.msg.detached"), "info");
    },
    [detach, t],
  );
  const requestDetach = React.useCallback(
    (deep: boolean) => {
      if (!detach) return;
      const targets = detachTargets(detach.document, detach.pageId, detach.selection);
      if (targets.length === 0) return;
      if (needsDetachConfirm(targets, deep)) setDetachAsk({ deep, count: countDetachInstances(detach.document, detach.pageId, detach.selection, deep), ids: detach.selection });
      else applyDetach(detach.selection, deep);
    },
    [detach, applyDetach],
  );
  let items: MenuItem[] = [];
  if (anchor?.select && selectionMenu) {
    items = selectionMenu().map((entry) => ({
      id: entry.id,
      label: entry.label,
      shortcut: formatShortcut(commands.find((command) => command.id === entry.id)?.shortcut ?? entry.key ?? null),
      onSelect: entry.run,
      testId: `canvas-menu-${entry.id}`,
    }));
  } else if (anchor) {
    // Not a command of the list of commands: it opens the list of the selection commands here.
    const open: EditorCommand = {
      id: "select-menu", label: t("command.selectMenu"), shortcut: null, defaultShortcut: null, keywords: "", available: true,
      unavailableReason: null, shortcutConflict: false, repeatable: false, rebindable: false,
      run: () => setAnchor({ x: anchor.x, y: anchor.y, select: true }),
    };
    items = canvasMenuItems(selectionMenu ? [...commands, open] : commands, selected, replaceLabel);
  }
  if (anchor && !anchor.select && detach && detachTargets(detach.document, detach.pageId, detach.selection).length > 0) {
    const locked = detachLockedReason(detach.document, detach.pageId, detach.selection);
    const detachItems: MenuItem[] = [{
      id: "detach",
      icon: <CommandIcon id="detach" />,
      label: t("layers.menu.detach"),
      disabled: locked !== null,
      ...(locked ? { title: locked } : {}),
      separatorBefore: true,
      testId: "canvas-menu-detach",
      onSelect: () => requestDetach(false),
    }];
    if (hasNestedInstance(detach.document, detach.pageId, detach.selection)) {
      detachItems.push({
        id: "detach-deep",
        icon: <CommandIcon id="detach-deep" />,
        label: t("layers.menu.detachDeep"),
        disabled: locked !== null,
        ...(locked ? { title: locked } : {}),
        testId: "canvas-menu-detach-deep",
        onSelect: () => requestDetach(true),
      });
    }
    const atDelete = items.findIndex((item) => item.id === "delete");
    items = atDelete >= 0 ? [...items.slice(0, atDelete), ...detachItems, ...items.slice(atDelete)] : [...items, ...detachItems];
  }
  return (
    <>
      {anchor && items.length > 0 ? (
        <ContextMenu
          key={`${anchor.x} ${anchor.y} ${anchor.select ?? false}`}
          label={t("editor.canvasMenu")}
          items={items}
          anchor={anchor}
          onClose={(restoreFocus) => {
            setAnchor(null);
            if (restoreFocus) focusCanvas();
          }}
        />
      ) : null}
      <DetachDialog
        open={detachAsk !== null}
        count={detachAsk?.count ?? 0}
        onCancel={() => setDetachAsk(null)}
        onConfirm={() => {
          if (detachAsk) applyDetach(detachAsk.ids, detachAsk.deep);
          setDetachAsk(null);
        }}
      />
    </>
  );
}
