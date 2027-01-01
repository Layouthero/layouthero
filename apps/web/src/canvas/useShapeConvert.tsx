// V5-F07: a shape has no points to edit. Asking for them offers to make it an ordinary path first, and goes on
// to the points when the path is there.
import * as React from "react";
import type { ApplyResult, CommandResult, Document, Node, Page, PreviewResult } from "@layouthero/core";
import { ConvertShapeDialog } from "./ConvertShapeDialog.tsx";
import { shownGeometry } from "./shownGeometry.ts";
import { convertToPathBatch } from "./shapeTools.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export function useShapeConvert(options: {
  document: Document;
  page: Page | null;
  sceneNodes: readonly SceneBox[] | null;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  report: (message: string) => void;
  /** Starts point editing of a path layer. */
  enter: (nodeId: string) => boolean;
}): { ask: (node: Node) => boolean; dialog: React.ReactNode } {
  const { document, page, sceneNodes, onCommand, onPreview, report, enter } = options;
  const [asked, setAsked] = React.useState<string | null>(null);
  const [next, setNext] = React.useState<string | null>(null);
  const node = asked ? page?.nodes.find((item) => item.id.value === asked) : undefined;

  // The path is in the page one render after the command.
  React.useEffect(() => {
    if (next === null) return;
    setNext(null);
    enter(next);
  }, [next, page, enter]);

  /** True when the request was for a shape and is dealt with here. */
  const ask = (target: Node): boolean => {
    if (!target.shape || target.locked) return false;
    setAsked(target.id.value);
    return true;
  };
  const confirm = () => {
    setAsked(null);
    if (!node?.shape || !page) return;
    const batch = convertToPathBatch(document, node, shownGeometry(page, node, sceneNodes));
    const preview = onPreview?.(batch);
    if (preview && !preview.ok) return report(preview.error.message);
    const applied = onCommand(batch);
    if (!applied.ok) return report(applied.error.message);
    setNext(node.id.value);
  };
  return {
    ask,
    dialog: (
      <ConvertShapeDialog
        open={Boolean(node?.shape)}
        name={node?.name ?? ""}
        kind={node?.shape?.kind ?? "star"}
        onClose={() => setAsked(null)}
        onConfirm={confirm}
      />
    ),
  };
}
