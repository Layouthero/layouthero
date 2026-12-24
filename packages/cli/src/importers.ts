// C4-04 import assessments — Figma REST API and Penpot RPC API.
// Permission gate: without a token and the required scope, no request is attempted.
export interface ImportAuth {
  accessToken?: string;
  scopes?: string[];
}

export interface ImportDeps {
  fetchJson?: (url: string, init: { headers: Record<string, string>; method?: string; body?: string }) => Promise<unknown>;
}

export interface ImportMapping {
  frames: string[];
  texts: Array<{ id: string; text: string }>;
  components: string[];
  instances: string[];
}

export interface ImportAssessment {
  provider: "figma" | "penpot";
  apiVersion: string;
  apiEndpoint: string;
  rights: string[];
  authorized: boolean;
  attempted: boolean;
  networkCalls: number;
  ok: boolean;
  error?: "PERMISSION_REQUIRED" | "FETCH_FAILED" | "UNSUPPORTED_PAYLOAD";
  requestedScope: string;
  mapping?: ImportMapping;
  losses: string[];
  unmapped: string[];
}

const FIGMA_RIGHTS = [
  "Use a Figma user OAuth/PAT token with file_read scope and only files the user may access.",
  "Respect Figma Developer Terms and the file owner's license; do not scrape or bypass permissions.",
  "Store tokens via @layouthero/secrets; never write them into imported documents or logs.",
];
const PENPOT_RIGHTS = [
  "Penpot is open source (MPL-2.0); use a user token permitted to read the target file/team.",
  "Respect the instance terms and asset licenses; self-hosted instances stay local unless the user opts in.",
  "Store tokens via @layouthero/secrets; never write them into imported documents or logs.",
];

const FIGMA_API_VERSION = "REST API v1 (/v1/files/:key), assessed 2026-12-19";
const PENPOT_API_VERSION = "RPC API command get-file (/api/rpc/command/get-file), Penpot 2.x, assessed 2026-12-19";

function denied(provider: "figma" | "penpot", scope: string): ImportAssessment {
  return {
    provider,
    apiVersion: provider === "figma" ? FIGMA_API_VERSION : PENPOT_API_VERSION,
    apiEndpoint: provider === "figma" ? "https://api.figma.com/v1/files/:key" : "https://<penpot-host>/api/rpc/command/get-file",
    rights: provider === "figma" ? FIGMA_RIGHTS : PENPOT_RIGHTS,
    authorized: false,
    attempted: false,
    networkCalls: 0,
    ok: false,
    error: "PERMISSION_REQUIRED",
    requestedScope: scope,
    losses: [],
    unmapped: [],
  };
}

function mapFigma(payload: any): { mapping: ImportMapping; losses: string[]; unmapped: string[] } {
  const mapping: ImportMapping = { frames: [], texts: [], components: [], instances: [] };
  const losses: string[] = [];
  const unmapped: string[] = [];
  const walk = (node: any): void => {
    if (!node || typeof node !== "object") return;
    switch (node.type) {
      case "FRAME":
        if (node.id) mapping.frames.push(String(node.id));
        break;
      case "TEXT":
        if (node.id) mapping.texts.push({ id: String(node.id), text: String(node.characters ?? "") });
        break;
      case "COMPONENT":
        if (node.id) mapping.components.push(String(node.id));
        break;
      case "INSTANCE":
        if (node.id) mapping.instances.push(String(node.id));
        break;
      case "VECTOR":
      case "BOOLEAN_OPERATION":
        unmapped.push(String(node.id ?? "unknown"));
        if (!losses.includes("Vectors/boolean operations are approximated as rects unless flattened.")) {
          losses.push("Vectors/boolean operations are approximated as rects unless flattened.");
        }
        break;
      case "GROUP":
      case "RECTANGLE":
      case "ELLIPSE":
      case "IMAGE":
      case "PAGE":
      case "DOCUMENT":
        break;
      default:
        if (node.id) unmapped.push(String(node.id));
        break;
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(payload?.document ?? payload);
  for (const loss of [
    "Prototype interactions and smart animate are not imported.",
    "Figma variables/modes map to tokens best-effort; mode switching is not preserved.",
    "Effects (blur, shadows, blend modes) are not imported.",
  ]) {
    losses.push(loss);
  }
  return { mapping, losses, unmapped };
}

function mapPenpot(payload: any): { mapping: ImportMapping; losses: string[]; unmapped: string[] } {
  const mapping: ImportMapping = { frames: [], texts: [], components: [], instances: [] };
  const losses: string[] = [];
  const unmapped: string[] = [];
  const walk = (node: any, isComponentRoot = false): void => {
    if (!node || typeof node !== "object") return;
    const type = String(node.type ?? "");
    if (node.id) {
      if (type === "frame" || type === "board" || node.shape === "board") mapping.frames.push(String(node.id));
      if (type === "text") mapping.texts.push({ id: String(node.id), text: String(node.content ?? node.text ?? "") });
      if (type === "component" || isComponentRoot) mapping.components.push(String(node.id));
      if (type === "instance" || type === "copy") mapping.instances.push(String(node.id));
      if (type === "path" || type === "svg-raw" || type === "bool") {
        unmapped.push(String(node.id));
        if (!losses.includes("Vector paths/svg-raw are approximated or skipped.")) {
          losses.push("Vector paths/svg-raw are approximated or skipped.");
        }
      }
    }
    for (const child of node.children ?? node.shapes ?? []) walk(child, false);
  };
  for (const page of payload?.pages ?? payload?.data?.pages ?? []) walk(page);
  for (const loss of [
    "Prototype interactions/flows are not imported.",
    "Penpot custom shadows, blur and layout grids are not imported.",
    "Penpot libraries/tokens map best-effort; nested library references are not resolved.",
  ]) {
    losses.push(loss);
  }
  return { mapping, losses, unmapped };
}

export async function assessFigmaImport(
  options: { fileKey: string; auth: ImportAuth; deps?: ImportDeps; endpoint?: string },
): Promise<ImportAssessment> {
  const scope = "file_read";
  if (!options.auth.accessToken || !options.auth.scopes?.includes(scope)) return denied("figma", scope);
  if (!options.deps?.fetchJson) return denied("figma", scope);
  const endpoint = options.endpoint ?? "https://api.figma.com/v1/files";
  const url = `${endpoint.replace(/\/$/, "")}/${encodeURIComponent(options.fileKey)}`;
  const result: ImportAssessment = {
    ...denied("figma", scope),
    apiEndpoint: endpoint,
    authorized: true,
    attempted: true,
    networkCalls: 1,
  };
  try {
    const payload = await options.deps.fetchJson(url, {
      headers: { Authorization: `Bearer ${options.auth.accessToken}` },
      method: "GET",
    });
    const mapped = mapFigma(payload);
    return {
      ...result,
      ok: true,
      mapping: mapped.mapping,
      losses: mapped.losses,
      unmapped: mapped.unmapped,
    };
  } catch (error) {
    return {
      ...result,
      ok: false,
      error: "FETCH_FAILED",
      losses: [`Request failed: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
}

export async function assessPenpotImport(
  options: { fileId: string; auth: ImportAuth; deps?: ImportDeps; endpoint?: string },
): Promise<ImportAssessment> {
  const scope = "read:files";
  if (!options.auth.accessToken || !options.auth.scopes?.includes(scope)) return denied("penpot", scope);
  if (!options.deps?.fetchJson) return denied("penpot", scope);
  const endpoint = options.endpoint ?? "https://design.penpot.app/api/rpc/command/get-file";
  const result: ImportAssessment = {
    ...denied("penpot", scope),
    apiEndpoint: endpoint,
    authorized: true,
    attempted: true,
    networkCalls: 1,
  };
  try {
    const payload = await options.deps.fetchJson(endpoint, {
      headers: {
        Authorization: `Bearer ${options.auth.accessToken}`,
        "Content-Type": "application/json",
      },
      method: "POST",
      body: JSON.stringify({ id: options.fileId }),
    });
    const mapped = mapPenpot(payload);
    return {
      ...result,
      ok: true,
      mapping: mapped.mapping,
      losses: mapped.losses,
      unmapped: mapped.unmapped,
    };
  } catch (error) {
    return {
      ...result,
      ok: false,
      error: "FETCH_FAILED",
      losses: [`Request failed: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
}
