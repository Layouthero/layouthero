// The engine of the step that keeps sizes at every width (`rangeKeep.ts`): a renderer of its own, loaded only for a
// project with width ranges, holding the fonts that text is measured with.
import * as React from "react";
import { CommandError, type Document, type Operation } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { translateNow } from "../i18n/index.ts";
import { withReleasedPercents } from "./percentByHand.ts";
import { needsRangeSizes, projectWith, saidSizes, withAssistantLayouts, withRangeSizes, type Project } from "./rangeKeep.ts";
import { syncDocumentAssets } from "./rendererAssets.ts";
import { useViewRenderer } from "./widthPicture.ts";
import { loadCanvasRenderer } from "./wasmArtifact.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

const none = () => new Promise<RustRenderer>(() => {});

export interface RangeKeeper {
  /** Why an edit is not written now: it needs this step, and the engine or its fonts are not here yet. */
  refusal: (document: Document, operations: readonly Operation[]) => CommandError | null;
  /** A batch of the editor with what keeps the sizes at every width; as it is while the engine loads. */
  keep: (document: Document, batch: CanvasBatch, drawn: readonly SceneBox[] | null | undefined) => CanvasBatch;
  /** The same for the operations of the assistant, which also switches layouts off by itself. */
  keepProposal: (document: Document, operations: readonly Operation[], drawn: readonly SceneBox[] | null | undefined) => Operation[];
}

export function useRangeKeeper(
  loadRenderer: ((signal?: AbortSignal) => Promise<RustRenderer>) | undefined,
  document: Document | undefined,
  assetUrls: React.RefObject<Readonly<Record<string, string>>>,
): RangeKeeper {
  const { renderer, failed } = useViewRenderer(document?.manifest.breakpoints?.length ? (loadRenderer ?? loadCanvasRenderer) : none);
  /** The engine whose fonts have arrived: before that it measures text with others. */
  const [measured, setMeasured] = React.useState<RustRenderer | null>(null);
  React.useEffect(() => {
    if (!renderer || !document) return;
    const { settled } = syncDocumentAssets(renderer, document, assetUrls.current ?? {});
    if (!settled) setMeasured(renderer);
    else void settled.catch(() => {}).then(() => setMeasured(renderer));
  }, [renderer, document, assetUrls]);
  return React.useMemo(() => {
    const project: Project | null = renderer && measured === renderer ? projectWith(renderer) : null;
    const keep: RangeKeeper["keep"] = (from, batch, drawn) => {
      const kept = project ? withRangeSizes(from, batch, project, drawn) : batch;
      return kept === batch ? batch : { ...kept, asked: batch.asked ?? batch.operations };
    };
    return {
      refusal: (from, operations) => {
        if (project || !needsRangeSizes(from, operations)) return null;
        const engine = failed ? "failed" : "loading";
        // In words already: some places show the message of an error as it is.
        return new CommandError("VALIDATION", translateNow(`cmdErr.engine.${engine}`), { engine });
      },
      keep,
      keepProposal: (from, operations, drawn) => {
        const laid = drawn ? withAssistantLayouts(from, operations, drawn) : [...operations];
        let batch: CanvasBatch = { expected_revision: from.manifest.revision, operations: laid };
        // Only what this added follows the rules of a hand edit; the assistant's own operations stay as written.
        if (laid.length > operations.length) batch = withReleasedPercents(from, batch);
        return [...(project ? withRangeSizes(from, batch, project, drawn, saidSizes(operations)) : batch).operations];
      },
    };
  }, [renderer, measured, failed]);
}
