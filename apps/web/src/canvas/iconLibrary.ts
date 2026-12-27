// V5-F09: what ties the icons of the library to the inspector. A part of the inspector asks for another icon;
// the editor opens the icons, and the one that is chosen takes the place of the old one.
import * as React from "react";
import { iconRefusal, type Document, type IconDrawing, type ApplyResult, type CommandResult, type Node } from "@layouthero/core";
import { setInstanceOverrideCommand } from "./componentCommand.ts";
import type { CanvasBatch } from "./types.ts";

/** What the next chosen icon replaces. */
export type IconSwap =
  | { kind: "layers"; ids: readonly string[] }
  | { kind: "instance"; instanceId: string; key: string };

export const IconSwapContext = React.createContext<((swap: IconSwap) => void) | null>(null);

export interface IconLibraryProps {
  /** The icons were asked for from elsewhere and are not shown yet. */
  wanted: boolean;
  onShown: () => void;
  swapping: number;
  onCancelSwap: () => void;
  onChoose: (drawing: IconDrawing) => string | null;
}

/** The layers of a selection when every one of them is an icon that can be swapped; else none. */
export function selectedIcons(nodes: readonly Node[]): Node[] {
  return nodes.length > 0 && nodes.every((node) => iconRefusal(node) === null) ? [...nodes] : [];
}

export const swapBatch = (document: Document, nodes: readonly Node[], drawing: IconDrawing): CanvasBatch => ({
  expected_revision: document.manifest.revision,
  operations: nodes.map((node) => ({ kind: "SwapIcon" as const, id: node.id, drawing })),
});

export function useIconLibrary(input: {
  document: Document | undefined;
  pageId: string | undefined;
  selection: readonly string[];
  onCommand: ((batch: CanvasBatch) => CommandResult<ApplyResult>) | undefined;
  /** Puts a new icon on the canvas; answers what was wrong. */
  insert: (drawing: IconDrawing) => string | null;
  /** Shows the library. */
  open: () => void;
  errorText: (result: CommandResult<ApplyResult>) => string;
}) {
  const [swap, setSwap] = React.useState<IconSwap | null>(null);
  const [wanted, setWanted] = React.useState(false);
  const latest = React.useRef(input);
  latest.current = input;

  const show = React.useCallback(() => {
    setWanted(true);
    latest.current.open();
  }, []);
  const ask = React.useCallback(
    (next: IconSwap) => {
      setSwap(next);
      show();
    },
    [show],
  );
  const onShown = React.useCallback(() => setWanted(false), []);

  // Another selection: the swap that was asked for is over.
  const chosen = input.selection.join(" ");
  React.useEffect(() => {
    setSwap((now) => {
      if (!now) return now;
      return chosen === (now.kind === "layers" ? now.ids.join(" ") : now.instanceId) ? now : null;
    });
  }, [chosen]);

  const onChoose = React.useCallback(
    (drawing: IconDrawing): string | null => {
      const { document, pageId, onCommand, insert, errorText } = latest.current;
      if (!swap) return insert(drawing);
      if (!document || !pageId || !onCommand) return null;
      let batch: CanvasBatch;
      if (swap.kind === "layers") {
        const page = document.manifest.pages.find((item) => item.id.value === pageId);
        const nodes = selectedIcons((page?.nodes ?? []).filter((node) => swap.ids.includes(node.id.value)));
        if (nodes.length !== swap.ids.length) return null;
        batch = swapBatch(document, nodes, drawing);
      } else {
        // Another icon takes no label from the one it replaces: the label names the old icon.
        // Choosing the icon already set keeps its label.
        const current = document.manifest.pages.find((item) => item.id.value === pageId)?.nodes.find((item) => item.id.value === swap.instanceId)?.overrides[swap.key] as IconDrawing | undefined;
        const another = current?.icon !== undefined && (current.icon.set !== drawing.icon.set || current.icon.name !== drawing.icon.name);
        const { label: _label, ...withoutLabel } = drawing.icon;
        const value = another ? { ...drawing, icon: withoutLabel } : drawing;
        const built = setInstanceOverrideCommand({ document, pageId, instanceId: swap.instanceId, key: swap.key, value });
        if (!built.ok) return built.message;
        batch = built.batch;
      }
      const result = onCommand(batch);
      if (!result.ok) return errorText(result);
      setSwap(null);
      return null;
    },
    [swap],
  );

  const library: IconLibraryProps = {
    wanted,
    onShown,
    swapping: swap ? (swap.kind === "layers" ? swap.ids.length : 1) : 0,
    onCancelSwap: () => setSwap(null),
    onChoose,
  };
  return { library, ask, show };
}
