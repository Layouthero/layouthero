// Context composer — M3-04.
// Selects readable nodes, tokens and assets for a scoped AI task,
// previews the context size, and composes a TaskContext without mutating
// the document. Excluded data is absent from the outgoing model request.

import {
  type TaskContext,
  type TaskEvent,
  type ComposerOptions,
  nowIso,
} from "./types";

const DEFAULT_MAX_CONTEXT_TOKENS = 4000;
const DEFAULT_MAX_PREVIEW_SIZE_ESTIMATE = 8000;

function estimateTokens(text: string): number {
  // Rough heuristic: ~4 characters per token.
  return Math.ceil(text.length / 4);
}

function containsSecretLike(text: string): boolean {
  const patterns = [
    /\bsk-[A-Za-z0-9_-]{12,}\b/,
    /\bAIza[0-9A-Za-z_-]{20,}\b/,
    /\bghp_[0-9A-Za-z]{20,}\b/,
    /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i,
  ];
  return patterns.some((p) => p.test(text));
}

export interface ComposerContextOptions {
  brief: string;
  selectedFrameIds: string[];
  selectedTokenIds: string[];
  assetIds: string[];
  revision: string;
}

export class ContextComposer {
  private options: ComposerOptions;

  constructor(options: ComposerOptions = {}) {
    this.options = {
      maxContextTokens: options.maxContextTokens ?? DEFAULT_MAX_CONTEXT_TOKENS,
      maxPreviewSizeEstimate: options.maxPreviewSizeEstimate ?? DEFAULT_MAX_PREVIEW_SIZE_ESTIMATE,
    };
  }

  /** Validate that the selection is not stale against the given revision. */
  isStale(revision: string, currentRevision: string): boolean {
    return revision !== currentRevision;
  }

  /** Estimate the token size of the composed context. */
  estimateSize(opts: ComposerContextOptions): number {
    let size = estimateTokens(opts.brief);
    size += estimateTokens(opts.selectedFrameIds.join(","));
    size += estimateTokens(opts.selectedTokenIds.join(","));
    size += estimateTokens(opts.assetIds.join(","));
    size += estimateTokens(opts.revision);
    return size;
  }

  /** Check whether the context exceeds the max token budget. */
  exceedsBudget(opts: ComposerContextOptions): boolean {
    return this.estimateSize(opts) > this.options.maxContextTokens!;
  }

  /** Check whether the context contains secret-like data that must be excluded. */
  hasForbiddenData(opts: ComposerContextOptions): boolean {
    const all = `${opts.brief} ${opts.selectedFrameIds.join(" ")} ${opts.selectedTokenIds.join(" ")} ${opts.assetIds.join(" ")}`;
    return containsSecretLike(all);
  }

  /** Compose a TaskContext from the selection. Throws if stale, too large, or contains forbidden data. */
  compose(opts: ComposerContextOptions, currentRevision: string): TaskContext {
    if (this.isStale(opts.revision, currentRevision)) {
      throw new Error("Stale selection: revision does not match current document.");
    }
    if (this.exceedsBudget(opts)) {
      throw new Error("Context too large: exceeds max context token budget.");
    }
    if (this.hasForbiddenData(opts)) {
      throw new Error("Forbidden data: secret-like values detected in context; exclude them before composing.");
    }

    const size = this.estimateSize(opts);
    const previewSizeEstimate = Math.min(size, this.options.maxPreviewSizeEstimate!);

    return {
      brief: opts.brief,
      selectedFrameIds: [...opts.selectedFrameIds],
      selectedTokenIds: [...opts.selectedTokenIds],
      assetIds: [...opts.assetIds],
      revision: opts.revision,
      previewSizeEstimate,
    };
  }

  /** Produce a composition event for logging/history. */
  composeEvent(taskId: string, context: TaskContext): TaskEvent {
    return {
      type: "progress",
      timestamp: nowIso(),
      data: {
        taskId,
        frameCount: context.selectedFrameIds.length,
        tokenCount: context.selectedTokenIds.length,
        assetCount: context.assetIds.length,
        previewSizeEstimate: context.previewSizeEstimate,
      },
    };
  }

  get maxContextTokens(): number {
    return this.options.maxContextTokens!;
  }

  get maxPreviewSizeEstimate(): number {
    return this.options.maxPreviewSizeEstimate!;
  }
}
