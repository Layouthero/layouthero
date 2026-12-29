import * as React from "react";
import type { ApplyResult, CommandResult, Document, PreviewResult } from "@layouthero/core";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import {
  buildSelectionSurfaceCommand,
  selectionSurfaceAvailability,
  type SelectionSurfaceActionId,
} from "./selectionSurface.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export interface SelectionSurfaceResult {
  ok: boolean;
  message: string;
}

export interface SelectionSurfaceController {
  /** Translated reason per action, or null when it can run. */
  unavailable: Partial<Record<SelectionSurfaceActionId, string | null>>;
  run: (id: SelectionSurfaceActionId) => void;
  /** Last outcome, shown as status or alert. Cleared when the selection changes. */
  result: SelectionSurfaceResult | null;
  /** Take the last outcome away. */
  dismiss?: () => void;
}

const DONE: Record<SelectionSurfaceActionId, MessageKey> = {
  "mask-make": "surface.cmd.done.maskMake",
  "mask-make-vector": "surface.cmd.done.maskMakeVector",
  "mask-release": "surface.cmd.done.maskRelease",
  "bool-union": "surface.cmd.done.bool",
  "bool-subtract": "surface.cmd.done.bool",
  "bool-intersect": "surface.cmd.done.bool",
  "bool-xor": "surface.cmd.done.bool",
  "bool-release": "surface.cmd.done.boolRelease",
};

export interface UseSelectionSurfaceOptions {
  document: Document | null;
  pageId: string | null;
  selection: readonly string[];
  canEdit: boolean;
  onCommand?: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  /** Where the engine drew the layers; a group that is made around them needs it. */
  sceneNodes?: readonly SceneBox[] | null;
  /** Called when an action made a layer of its own. */
  onSelectionChange?: (ids: string[]) => void;
}

/** Mask and boolean actions for the command palette (ED28, ED29). One batch = one undo step. */
export function useSelectionSurface(options: UseSelectionSurfaceOptions): SelectionSurfaceController {
  const { document, pageId, selection, canEdit, onCommand, onPreview, sceneNodes, onSelectionChange } = options;
  const { t } = useI18n();
  const [last, setResult] = React.useState<(SelectionSurfaceResult & { revision?: number }) | null>(null);
  // Said about the document that the action made: an undo or the next edit takes the words away.
  const result = last?.revision !== undefined && (document?.manifest.revision ?? 0) > last.revision ? null : last;
  const selectionKey = selection.join("\u0000");
  /** The selection that the last action itself made: its outcome stays on the screen. */
  const madeRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (madeRef.current !== selectionKey) setResult(null);
    madeRef.current = null;
  }, [selectionKey]);

  const unavailable = React.useMemo(() => {
    const out: Partial<Record<SelectionSurfaceActionId, string | null>> = {};
    if (!document || !pageId || !canEdit) return out;
    const availability = selectionSurfaceAvailability(document, pageId, selection);
    for (const [id, key] of Object.entries(availability) as Array<[SelectionSurfaceActionId, MessageKey | null]>) {
      out[id] = key ? t(key) : null;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document, pageId, canEdit, selectionKey, t]);

  const run = React.useCallback(
    (id: SelectionSurfaceActionId) => {
      if (!document || !pageId || !onCommand) return;
      const fail = (message: string) => setResult({ ok: false, message });
      const built = buildSelectionSurfaceCommand(document, pageId, selection, id, sceneNodes);
      if (!built.ok) {
        fail(built.reasonKey ? t(built.reasonKey) : built.message);
        return;
      }
      if (onPreview) {
        const preview = onPreview(built.batch);
        if (!preview.ok) {
          fail(preview.error.message);
          return;
        }
      }
      const applied = onCommand(built.batch);
      if (!applied.ok) {
        fail(applied.error.message);
        return;
      }
      if (built.selection && onSelectionChange) {
        madeRef.current = built.selection.join("\u0000");
        onSelectionChange(built.selection);
      }
      setResult({ ok: true, message: t(DONE[id]), revision: applied.value.revision });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [document, pageId, selectionKey, onCommand, onPreview, sceneNodes, onSelectionChange, t],
  );

  const dismiss = React.useCallback(() => setResult(null), []);
  return { unavailable, run, result, dismiss };
}
