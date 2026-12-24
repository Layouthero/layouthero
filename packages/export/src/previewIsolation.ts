// Preview isolation — SE10 (M5-03).
// Generated project HTML runs in a sandboxed iframe with an opaque origin
// (no allow-same-origin), a restrictive CSP and a token-gated message bridge.
// The preview never receives editor working data or provider tokens; unknown
// origins and invalid tokens are ignored without touching the document.
// Mutations are off by default and, when enabled, go through the core
// validated command API (DocumentStore.applyBatch) with revision checks.

import type { DocumentStore, Operation } from "@layouthero/core";

/** allow-scripts only: opaque origin, no access to editor storage/cookies/DOM. */
export const PREVIEW_SANDBOX = "allow-scripts";

/**
 * The only script a preview runs: it reports that the page is there and keeps links and forms from acting.
 * PREVIEW_CSP names it by its hash, so a script that got into the project's markup does not run.
 */
export const PREVIEW_BRIDGE =
  '(function(){var m=document.querySelector(\'meta[name="lh-preview-token"]\'),t=m.content;m.remove();function stop(e){e.preventDefault()}addEventListener("click",function(e){if(e.target.closest&&e.target.closest("a,area"))stop(e)},true);addEventListener("submit",stop,true);addEventListener("load",function(){parent.postMessage({token:t,type:"preview:ready"},"*")})})()';

/** No network, no frames, no forms, no base URI; inline styles and the bridge only. */
export const PREVIEW_CSP =
  "default-src 'none'; script-src 'sha256-BBVMSkPF5VXTsZBWPBHoAZC+Cdsj2Igs4yZjFDQyWzM='; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";

export interface PreviewSessionOptions {
  store: Pick<DocumentStore, "getRevision" | "applyBatch">;
  /** Generated project HTML (e.g. exportHtml output). */
  html: string;
  /** Session bridge token; generated when omitted. Never a provider token. */
  bridgeToken?: string;
  /** Origins allowed to talk to the bridge; srcdoc iframes report "null". */
  allowedOrigins?: string[];
  /** Preview mutations are denied unless explicitly enabled. */
  allowMutations?: boolean;
}

export interface PreviewMessageEvent {
  origin: string;
  data: unknown;
}

export interface PreviewMessageResult {
  handled: boolean;
  reason: string;
  revision?: number;
}

export interface PreviewIframeAttributes {
  sandbox: string;
  srcdoc: string;
  referrerPolicy: string;
}

export interface PreviewSession {
  iframeAttributes(): PreviewIframeAttributes;
  /** The only data ever handed to the preview: markup + CSP + bridge token. */
  previewPayload(): { html: string; csp: string; bridgeToken: string };
  handleMessage(event: PreviewMessageEvent): PreviewMessageResult;
}

function randomToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createPreviewSession(options: PreviewSessionOptions): PreviewSession {
  const bridgeToken = options.bridgeToken ?? randomToken();
  const allowedOrigins = options.allowedOrigins ?? ["null"];
  const allowMutations = options.allowMutations === true;

  const srcdoc =
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">` +
    `<meta name="lh-preview-token" content="${bridgeToken}"><script>${PREVIEW_BRIDGE}</script>` +
    `</head><body>${options.html}</body></html>`;

  return {
    iframeAttributes() {
      return { sandbox: PREVIEW_SANDBOX, srcdoc, referrerPolicy: "no-referrer" };
    },
    previewPayload() {
      return { html: options.html, csp: PREVIEW_CSP, bridgeToken };
    },
    handleMessage(event) {
      if (!allowedOrigins.includes(event.origin)) {
        return { handled: false, reason: "unknown origin ignored" };
      }
      if (!isRecord(event.data) || event.data["token"] !== bridgeToken) {
        return { handled: false, reason: "invalid bridge token ignored" };
      }
      const type = event.data["type"];
      if (type === "preview:ready") {
        return { handled: true, reason: "handshake", revision: options.store.getRevision() };
      }
      if (type === "preview:apply") {
        if (!allowMutations) {
          return { handled: false, reason: "preview mutations are disabled" };
        }
        const operations = event.data["operations"];
        const expectedRevision = event.data["expected_revision"];
        if (!Array.isArray(operations) || typeof expectedRevision !== "number") {
          return { handled: false, reason: "malformed mutation request" };
        }
        const result = options.store.applyBatch({
          expected_revision: expectedRevision,
          operations: operations as Operation[],
        });
        if (!result.ok) {
          return { handled: false, reason: `command rejected: ${result.error.code}` };
        }
        return { handled: true, reason: "applied via command API", revision: result.value.revision };
      }
      return { handled: false, reason: "unknown message type ignored" };
    },
  };
}
