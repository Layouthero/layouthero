// AI13: the edit audit runs here, so layout and rules never hold up the editor.
import type { LayoutEngine } from "@layouthero/quality";
import { openRustRenderer } from "@layouthero/renderer";
import { layoutOnlyEngine } from "../canvas/layoutProjections.ts";
import { createAuditHost, type AuditReply, type AuditRequest } from "./editAuditProtocol.ts";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<AuditRequest>) => void) | null;
  postMessage: (message: AuditReply) => void;
};

async function loadEngine(wasmUrl: string): Promise<LayoutEngine> {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`renderer WASM: HTTP ${response.status}`);
  return layoutOnlyEngine(await openRustRenderer(new Uint8Array(await response.arrayBuffer())));
}

const handle = createAuditHost((reply) => scope.postMessage(reply), loadEngine);
scope.onmessage = (event) => void handle(event.data);
