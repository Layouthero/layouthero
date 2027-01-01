// Public barrel exports — @layouthero/mcp (M3-07).
export type {
  McpTransport,
  McpJsonRpcRequest,
  McpJsonRpcResult,
  McpTool,
  McpSession,
  McpServerOptions,
  McpServer,
  McpStdioIo,
  McpApprovalGateOptions,
  BuildDefaultToolsOptions,
  BuildDocumentWideToolsOptions,
  McpAppliedInfo,
} from "./types";
export { McpServerImpl, createMcpServer, buildDefaultTools, buildInspectTool, buildValuesTool, serveStdio } from "./server";
export { buildDocumentWideTools } from "./documentWide";
export { withholding, mayTell, WITHHELD_REFUSAL } from "./withhold";
export type { Withholding, Disguised } from "./withhold";
export { buildFontTools, type FontLettersSource } from "./fonts";
export { buildSiteFileTools } from "./siteFiles";
export { guardArguments, guardResult, McpImage, MAX_REQUEST_CHARS, SERVER_INSTRUCTIONS, UNTRUSTED_NOTICE } from "./guard";
export { buildShapeTool, insertShapeOperations, setShapeOperations, SHAPE_KINDS, type ShapeInsert, type ShapeValues } from "./shapes";
export { buildIconTool, iconResults, insertIconOperations, namedDrawing, parseIconColor, swapIconOperations, MAX_ICON_HITS, type IconResult, type IconPlace } from "./icons";
export { buildOutlineTool, type OutlineEngine, type OutlinePlanResult } from "./outline";
