// Deterministic MockProvider — M3-01.
// A predictable, seedable mock provider for testing and local development.
// All outputs are deterministic given the same input and seed.

import {
  type Provider,
  type ProviderConfig,
  type ProviderCapability,
  type ProviderContext,
  type ProviderReadInput,
  type ProviderReadOutput,
  type ProviderProposeInput,
  type ProviderProposeOutput,
  type ProviderApplyInput,
  type ProviderApplyOutput,
  type ProviderRenderInput,
  type ProviderRenderOutput,
  type StreamHandler,
  type CancelToken,
} from "./types";
import { ProviderError, ProviderErrorCode } from "./errors";
import {
  chunkStreamEvent,
  toolCallStreamEvent,
  toolResultStreamEvent,
  progressStreamEvent,
  streamWithOneEnd,
} from "./stream";
import { throwIfCancelled } from "./cancel";

const DEFAULT_SEED = "layouthero-mock-v1";

function textToBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    bytes[i] = text.charCodeAt(i);
  }
  return bytes;
}

function deterministicHash(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    const char = input.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return Math.abs(hash);
}

function deterministicChoice<T>(items: T[], seed: string, index: number): T {
  const h = deterministicHash(`${seed}:${index}`);
  return items[h % items.length];
}

interface MockProposalRecord {
  proposal_id: string;
  prompt: string;
  context: ProviderContext;
  operations: unknown[];
  created_at: string;
}

export class MockProvider implements Provider {
  readonly id: string;
  readonly name: string;
  readonly kind = "mock" as const;
  readonly enabled: boolean;
  readonly capabilities: ProviderCapability;

  private proposals = new Map<string, MockProposalRecord>();
  private cancelTokens = new Set<CancelToken>();
  private seed: string;
  /** Cut the streamed answer off in the middle of its JSON, as a dropped connection does. */
  private interrupt: "truncated_json" | null;

  constructor(config: ProviderConfig, seed?: string, interrupt: "truncated_json" | null = null) {
    this.interrupt = interrupt;
    this.id = config.id;
    this.name = config.name;
    this.enabled = config.enabled;
    this.seed = seed ?? DEFAULT_SEED;

    this.capabilities = {
      tools: ["read", "propose", "apply", "render", "cancel", "capabilities"],
      streaming: true,
      cancel: true,
      max_context_tokens: 8192,
      output_formats: ["png", "svg", "json"],
      auth_required: false,
      metadata: { provider: "mock", version: "0.1.0", deterministic: true },
    };

    config.capabilities = { ...this.capabilities };
  }

  getCapabilities(): ProviderCapability {
    return { ...this.capabilities };
  }

  read(input: ProviderReadInput, signal?: CancelToken): Promise<ProviderReadOutput> {
    return this.withCancellation(signal, async () => {
      throwIfCancelled(signal);
      await Promise.resolve();
      const results: ProviderReadOutput["results"] = [];
      const total = 5;
      for (let i = 0; i < total; i++) {
        throwIfCancelled(signal);
        results.push({
          id: `mock-item-${i}`,
          title: `Mock Item ${i + 1}`,
          content: `Deterministic content for query "${input.query}" item ${i + 1} (seed: ${this.seed})`,
          score: 0.9 - i * 0.1,
        });
      }
      if (input.limit !== undefined && input.limit < results.length) {
        results.length = input.limit;
      }
      return { results, total };
    });
  }

  propose(input: ProviderProposeInput, signal?: CancelToken): Promise<ProviderProposeOutput> {
    return this.withCancellation(signal, async () => {
      throwIfCancelled(signal);
      // Yield to allow cancellation to take effect before synchronous work.
      await Promise.resolve();
      throwIfCancelled(signal);
      const proposalId = `prop-${deterministicHash(input.prompt + this.seed)}`;
      const operations = this.buildDeterministicOperations(input.prompt);
      const record: MockProposalRecord = {
        proposal_id: proposalId,
        prompt: input.prompt,
        context: input.context,
        operations,
        created_at: new Date().toISOString(),
      };
      this.proposals.set(proposalId, record);
      throwIfCancelled(signal);
      return {
        proposal_id: proposalId,
        summary: `Mock proposal for: ${input.prompt.slice(0, 60)}${input.prompt.length > 60 ? "..." : ""}`,
        operations,
        diagnostics: [],
      };
    });
  }

  apply(input: ProviderApplyInput, signal?: CancelToken): Promise<ProviderApplyOutput> {
    return this.withCancellation(signal, async () => {
      throwIfCancelled(signal);
      await Promise.resolve();
      const record = this.proposals.get(input.proposal_id);
      if (!record) {
        throw new ProviderError(
          ProviderErrorCode.PROVIDER_NOT_FOUND,
          `Proposal "${input.proposal_id}" not found.`,
        );
      }
      if (input.expected_revision !== undefined && input.expected_revision !== record.context.revision) {
        throw new ProviderError(
          ProviderErrorCode.INVALID_INPUT,
          `Expected revision ${input.expected_revision} but proposal context revision is ${record.context.revision}.`,
          { details: { expected: input.expected_revision, actual: record.context.revision } },
        );
      }
      throwIfCancelled(signal);
      return {
        ok: true,
        revision: (record.context.revision ?? 0) + 1,
        changed_ids: record.operations.map((_op, idx) => `mock-op-${idx}`),
        diagnostics: [],
      };
    });
  }

  render(input: ProviderRenderInput, signal?: CancelToken): Promise<ProviderRenderOutput> {
    return this.withCancellation(signal, async () => {
      throwIfCancelled(signal);
      await Promise.resolve();
      const format = input.format ?? "png";
      const width = input.width ?? 1440;
      const height = input.height ?? 900;
      const seed = `${input.document_id}:${input.page_id ?? "root"}:${width}:${height}:${format}:${this.seed}`;
      const hash = deterministicHash(seed);
      const data = `Mock render of document ${input.document_id} at ${width}x${height} (${format}, seed-hash=${hash})`;
      const bytes = textToBytes(data);
      return {
        format,
        data: bytes,
        byte_length: bytes.byteLength,
      };
    });
  }

  streamPropose(
    input: ProviderProposeInput,
    onEvent: StreamHandler,
    signal?: CancelToken,
  ): Promise<ProviderProposeOutput> {
    return streamWithOneEnd(onEvent, signal, "mock propose stream", () =>
      this.withCancellation(signal, async () => {
        const proposalId = `prop-stream-${deterministicHash(input.prompt + this.seed)}`;
        const operations = this.buildDeterministicOperations(input.prompt);

        // The answer arrives in fragments and counts only once the whole of it parses.
        const answer = JSON.stringify({ operations });
        const sent = this.interrupt === "truncated_json" ? answer.slice(0, Math.floor(answer.length / 2)) : answer;
        const size = 32;
        const total = Math.ceil(sent.length / size);
        let received = "";
        for (let i = 0; i < total; i++) {
          const fragment = sent.slice(i * size, (i + 1) * size);
          received += fragment;
          await this.emit(onEvent, chunkStreamEvent(fragment), signal);
          await this.emit(onEvent, progressStreamEvent(i + 1, total, `Fragment ${i + 1} of ${total}`), signal);
        }
        try {
          JSON.parse(received);
        } catch {
          throw new ProviderError(ProviderErrorCode.SCHEMA_VALIDATION_ERROR, "The streamed answer is not complete JSON.");
        }

        await this.emit(onEvent, toolCallStreamEvent("propose", { prompt: input.prompt }, "Calling propose tool"), signal);
        await this.emit(
          onEvent,
          toolResultStreamEvent("propose", { operations, proposal_id: proposalId }, "Propose tool completed"),
          signal,
        );
        this.proposals.set(proposalId, {
          proposal_id: proposalId,
          prompt: input.prompt,
          context: input.context,
          operations,
          created_at: new Date().toISOString(),
        });
        return {
          proposal_id: proposalId,
          summary: `Mock streamed proposal for: ${input.prompt.slice(0, 50)}...`,
          operations,
          diagnostics: [],
        };
      }),
    );
  }

  streamRender(
    input: ProviderRenderInput,
    onEvent: StreamHandler,
    signal?: CancelToken,
  ): Promise<ProviderRenderOutput> {
    return streamWithOneEnd(onEvent, signal, "mock render stream", () => this.withCancellation(signal, async () => {
      const format = input.format ?? "png";
      const width = input.width ?? 1440;
      const height = input.height ?? 900;


      const steps = ["analyzing document", "computing layout", "rasterizing", "encoding output"];
      for (let i = 0; i < steps.length; i++) {
        throwIfCancelled(signal);
        await this.emit(
          onEvent,
          progressStreamEvent(i + 1, steps.length, steps[i]),
          signal,
        );
        await this.emit(
          onEvent,
          chunkStreamEvent(`[${steps[i]}] `),
          signal,
        );
      }

      throwIfCancelled(signal);
      const seed = `${input.document_id}:${input.page_id ?? "root"}:${width}:${height}:${format}:${this.seed}`;
      const hash = deterministicHash(seed);
      const data = `Mock render of document ${input.document_id} at ${width}x${height} (${format}, seed-hash=${hash})`;
      const bytes = textToBytes(data);

      return {
        format,
        data: bytes,
        byte_length: bytes.byteLength,
      };
    }));
  }

  cancel(signal: CancelToken): void {
    signal.cancel();
    this.cancelTokens.add(signal);
  }

  dispose(): void {
    this.proposals.clear();
    for (const token of this.cancelTokens) {
      token.cancel();
    }
    this.cancelTokens.clear();
  }

  private async withCancellation<T>(
    signal: CancelToken | undefined,
    operation: () => Promise<T>,
  ): Promise<T> {
    if (!signal) return operation();
    if (signal.cancelled) {
      throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED, "Operation was cancelled.");
    }
    return Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        const unsub = signal.onCancel(() => {
          unsub();
          reject(new ProviderError(ProviderErrorCode.REQUEST_CANCELLED, "Operation was cancelled."));
        });
      }),
    ]);
  }

  private async emit(
    handler: StreamHandler | undefined,
    event: unknown,
    signal?: CancelToken,
  ): Promise<void> {
    if (!handler) return;
    throwIfCancelled(signal);
    const result = handler(event as never);
    if (result instanceof Promise) {
      await result;
    }
    throwIfCancelled(signal);
  }

  private buildDeterministicOperations(prompt: string): unknown[] {
    const hash = deterministicHash(prompt + this.seed);
    const opCount = 2 + (hash % 4); // 2-5 operations
    const ops: unknown[] = [];
    const opTypes = ["createNode", "updateNode", "setStyle", "createToken"];
    for (let i = 0; i < opCount; i++) {
      const opType = deterministicChoice(opTypes, this.seed, i);
      ops.push({
        op: opType,
        id: `mock-op-${i}`,
        target_id: `mock-target-${i}`,
        properties: {
          name: `Mock ${opType} ${i}`,
          deterministic: true,
          seed_hash: hash,
        },
      });
    }
    return ops;
  }
}

export function createMockProvider(
  config: ProviderConfig,
  seed?: string,
): MockProvider {
  return new MockProvider(config, seed);
}

export function createDefaultMockConfig(
  id: string = "mock-provider-1",
  enabled: boolean = true,
): ProviderConfig {
  return {
    id,
    name: "Mock Provider",
    kind: "mock",
    enabled,
    capabilities: {
      tools: ["read", "propose", "apply", "render", "cancel", "capabilities"],
      streaming: true,
      cancel: true,
      max_context_tokens: 8192,
      output_formats: ["png", "svg", "json"],
      auth_required: false,
      metadata: { provider: "mock", version: "0.1.0", deterministic: true },
    },
  };
}
