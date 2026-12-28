import { openRustRenderer } from "@layouthero/renderer";
import { createReviewAuditHost, type ReviewAuditReply, type ReviewAuditRequest } from "./reviewAuditProtocol.ts";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ReviewAuditRequest>) => void) | null;
  postMessage: (message: ReviewAuditReply) => void;
};

const handle = createReviewAuditHost((reply) => scope.postMessage(reply), openRustRenderer);
scope.onmessage = (event) => void handle(event.data);
