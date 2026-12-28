import { openRustRenderer } from "@layouthero/renderer";
import { createPagePictureHost, type PagePictureReply, type PagePictureRequest } from "./pagePictureProtocol.ts";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PagePictureRequest>) => void) | null;
  postMessage: (message: PagePictureReply) => void;
};

const handle = createPagePictureHost((reply) => scope.postMessage(reply), openRustRenderer);
scope.onmessage = (event) => void handle(event.data);
