// Test helpers for the AI pipeline: a fake Provider injected through the existing provider
// interface, and a saved loopback profile. No network, no keys.
import type { Document, Node, Operation, Token } from "@layouthero/core";
import { parseId } from "@layouthero/core";
import type {
  Provider,
  ProviderCapability,
  ProviderProposeInput,
  ProviderProposeOutput,
  CancelToken,
} from "@layouthero/provider";
import { ProviderError, ProviderErrorCode } from "@layouthero/provider";
import { saveAiProfile, type SavedAiProfile } from "./aiProfiles.ts";
import { setAiProviderFactoryForTests } from "./aiPipeline.ts";

export const TEST_PROFILE: SavedAiProfile = {
  id: "fake-local",
  name: "Fake local",
  endpoint: "http://127.0.0.1:65500/v1",
  model: "fake-model",
};

export type FakePropose = (
  input: ProviderProposeInput,
  signal: CancelToken | undefined,
) => Promise<ProviderProposeOutput> | ProviderProposeOutput;

export class FakeProvider implements Provider {
  readonly id = "fake-local";
  readonly name = "Fake local";
  readonly kind = "local" as const;
  readonly enabled = true;
  readonly calls: ProviderProposeInput[] = [];
  private readonly handler: FakePropose;
  constructor(handler: FakePropose) {
    this.handler = handler;
  }
  getCapabilities(): ProviderCapability {
    return { tools: ["propose"], streaming: false, cancel: true, output_formats: ["json"], auth_required: false, metadata: {} };
  }
  async propose(input: ProviderProposeInput, signal?: CancelToken): Promise<ProviderProposeOutput> {
    this.calls.push(input);
    return this.handler(input, signal);
  }
  async read(): Promise<never> {
    throw new ProviderError(ProviderErrorCode.PROVIDER_NOT_IMPLEMENTED);
  }
  async apply(): Promise<never> {
    throw new ProviderError(ProviderErrorCode.PROVIDER_NOT_IMPLEMENTED);
  }
  async render(): Promise<never> {
    throw new ProviderError(ProviderErrorCode.PROVIDER_NOT_IMPLEMENTED);
  }
  async streamPropose(input: ProviderProposeInput): Promise<ProviderProposeOutput> {
    return this.propose(input);
  }
  async streamRender(): Promise<never> {
    throw new ProviderError(ProviderErrorCode.PROVIDER_NOT_IMPLEMENTED);
  }
  cancel(signal: CancelToken): void {
    signal.cancel();
  }
  dispose(): void {}
}

/** Saves the profile and routes the pipeline to a fake provider. Returns the provider for assertions. */
export function installFakeAi(handler: FakePropose): FakeProvider {
  const provider = new FakeProvider(handler);
  saveAiProfile(TEST_PROFILE);
  setAiProviderFactoryForTests(async () => provider);
  return provider;
}

export function resetFakeAi(): void {
  setAiProviderFactoryForTests(null);
  window.localStorage.clear();
}

function findNode(doc: Document, id: string): Node | undefined {
  for (const page of doc.manifest.pages) {
    const node = page.nodes.find((entry) => entry.id.value === id);
    if (node) return node;
  }
  return undefined;
}

/** Green fill for a frame; in documents with tokens also an accent token and a bound node. */
export function greenFrameOperations(document: Document, frameId: string): Operation[] {
  const green = { kind: "solid" as const, r: 16, g: 185, b: 129, a: 255 };
  const operations: Operation[] = [{ kind: "SetStyle", id: parseId(frameId), paint: green }];
  const target = findNode(document, frameId);
  if (!target || document.tokens.length === 0) return operations;
  const tokenId = parseId(`ai-token-${frameId}`);
  const nodeId = parseId(`ai-node-${frameId}`);
  const token: Token = {
    id: tokenId,
    name: "ai.accent",
    kind: { kind: "color" },
    value: { r: 16, g: 185, b: 129, a: 255 },
    alias: null,
  };
  operations.push({ kind: "CreateToken", token });
  operations.push({
    kind: "CreateNode",
    node: {
      id: nodeId,
      kind: "rect",
      name: "AI accent",
      parent_id: null,
      children: [],
      visible: true,
      locked: false,
      geometry: { x: target.geometry.x + 12, y: target.geometry.y + 12, width: 48, height: 48, rotation: 0 },
      layout: { kind: "none" },
      size_mode: ["fixed", "fixed"],
      min: [0, 0],
      max: [10000, 10000],
      paint: green,
      asset_ref: null,
      component_ref: null,
      overrides: {},
      semantic_role: null,
      token_bindings: { fill: tokenId },
    },
  });
  return operations;
}
