/**
 * The only script of the frame an extension lives in: it starts the extension's code as a worker. The policy of the
 * built page names it by its hash (contentPolicy.ts), so the text may not depend on anything.
 */
export const EXTENSION_FRAME_SCRIPT =
  'onmessage=function(e){onmessage=null;new Worker(URL.createObjectURL(new Blob([e.data],{type:"text/javascript"}))).postMessage(0,[e.ports[0]])}';
