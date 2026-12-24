// Component mapping — C6-04 (M6-06, view 63).
// Read-only index from stable design IDs to repository path/export/props.
// Reads repository files only after a read-permission check; never writes.
import fs from "node:fs";
import path from "node:path";
import type { ReadPermissionDecision } from "./permissionTypes";

export type MappingValidationStatus = "valid" | "stale" | "missing" | "ambiguous";

export type MappingIssueCode =
  | "PATH_MISSING"
  | "EXPORT_MISSING"
  | "EXPORT_AMBIGUOUS"
  | "MAPPING_AMBIGUOUS"
  | "PROP_MISSING"
  | "PROPS_UNVERIFIED"
  | "MAPPING_STALE_COMMIT"
  | "MAPPING_STALE_REF";

export interface MappingIssue {
  code: MappingIssueCode;
  message: string;
}

/** A recorded mapping. commit/ref record when the mapping was verified. */
export interface ComponentMappingRecord {
  designId: string;
  path: string;
  exportName: string;
  props: string[];
  commit: string;
  ref: string;
}

export interface ValidatedComponentMapping {
  designId: string;
  repositoryPath: string;
  exportName: string;
  /** Props requested by the design mapping. */
  props: string[];
  /** Props found on the repository component (empty when unresolved). */
  repositoryProps: string[];
  missingProps: string[];
  commit: string;
  ref: string;
  currentCommit: string;
  currentRef: string;
  validationStatus: MappingValidationStatus;
  issues: MappingIssue[];
  alternatives?: Array<{ repositoryPath: string; exportName: string }>;
}

/** Read-only repository view used by the mapper. */
export interface RepositoryReadAccess {
  getRef(): string;
  getCommit(): string;
  readFile(relPath: string): string | null;
  listFiles(): string[];
}

export interface MappingPermissionGate {
  checkRead(resource: string): ReadPermissionDecision;
}

/** Read scope required before any repository content is exposed. */
export const MAPPING_READ_SCOPE = "repo:read";

/**
 * Create a read-scope gate. Scope strings are checked against the configured
 * read scope (default "repo:read"). Deny by default: an actor without the
 * scope gets no mapping. When resourceId is set, the gate only allows that
 * repository resource.
 */
export function createMappingReadGate(options: {
  actorId: string;
  scopes: readonly string[];
  resourceId?: string;
  readScope?: string;
}): MappingPermissionGate {
  const scope = options.readScope ?? MAPPING_READ_SCOPE;
  return {
    checkRead(resource: string): ReadPermissionDecision {
      if (options.resourceId !== undefined && options.resourceId !== resource) {
        return {
          ok: false,
          reason: `actor '${options.actorId}' has no read grant for repository resource '${resource}'`,
        };
      }
      if (!options.scopes.includes(scope)) {
        return {
          ok: false,
          reason: `actor '${options.actorId}' lacks read scope '${scope}'`,
        };
      }
      return { ok: true };
    },
  };
}

export interface BuildMappingManifestInput {
  documentId?: string;
  designIds: readonly string[];
  mappings: readonly ComponentMappingRecord[];
  repo: RepositoryReadAccess;
  permission: MappingPermissionGate;
  /** Repository resource checked by the permission gate. */
  resourceId?: string;
}

export interface MappingSummary {
  designIds: number;
  mapped: number;
  valid: number;
  stale: number;
  missing: number;
  ambiguous: number;
  unmapped: number;
}

export interface MappingManifest {
  schema: "layouthero-component-mapping-v1";
  generatedAt: string;
  documentId?: string;
  repository: { ref: string; commit: string } | null;
  status: "ready" | "blocked";
  exposed: boolean;
  blockedReason?: string;
  mappings: ValidatedComponentMapping[];
  unmappedIds: string[];
  summary: MappingSummary;
  readOnly: true;
}

export function isSafeRepoPath(relPath: string): boolean {
  if (!relPath || relPath.startsWith("/") || relPath.includes("\\") || relPath.includes("\0")) {
    return false;
  }
  const parts = relPath.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return false;
  // Any spelling: on macOS and Windows ".GIT" is the same folder. Control characters would redraw a terminal.
  if (parts.some((part) => part.toLowerCase() === ".git") || /\p{Cc}/u.test(relPath)) return false;
  return true;
}

/**
 * Read-only access to a directory (for example a fixture repository checkout).
 * Path escapes and .git internals are rejected. No write methods exist.
 */
export function createDirectoryReadAccess(
  rootDir: string,
  revision: { ref: string; commit: string },
): RepositoryReadAccess {
  const root = path.resolve(rootDir);
  const walk = (dir: string, prefix: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out.push(...walk(path.join(dir, entry.name), rel));
      } else if (entry.isFile()) {
        out.push(rel);
      }
    }
    return out;
  };
  return {
    getRef: () => revision.ref,
    getCommit: () => revision.commit,
    readFile: (relPath: string): string | null => {
      if (!isSafeRepoPath(relPath)) return null;
      const abs = path.resolve(root, relPath);
      if (abs !== root && !abs.startsWith(root + path.sep)) return null;
      try {
        // A link inside the folder may point out of it.
        if (!fs.realpathSync(abs).startsWith(fs.realpathSync(root) + path.sep)) return null;
        return fs.readFileSync(abs, "utf8");
      } catch {
        return null;
      }
    },
    listFiles: () => walk(root, ""),
  };
}

interface ExportMatch {
  kind: "declaration" | "reexport";
  target?: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Parse export declarations and re-exports for one symbol name. */
export function parseExportMatches(content: string, exportName: string): ExportMatch[] {
  const matches: ExportMatch[] = [];
  const name = escapeRegExp(exportName);
  const declarationPatterns = [
    new RegExp(`\\bexport\\s+(?:default\\s+)?(?:async\\s+)?function\\s+${name}\\b`, "g"),
    new RegExp(`\\bexport\\s+(?:const|let|var)\\s+${name}\\b`, "g"),
    new RegExp(`\\bexport\\s+class\\s+${name}\\b`, "g"),
  ];
  for (const pattern of declarationPatterns) {
    const found = content.match(pattern);
    if (found) {
      for (let i = 0; i < found.length; i++) matches.push({ kind: "declaration" });
    }
  }
  const bracePattern = /\bexport\s*\{([^}]*)\}(?:\s*from\s*["']([^"']+)["'])?/g;
  for (const match of content.matchAll(bracePattern)) {
    const items = match[1] ?? "";
    const fromPath = match[2];
    for (const rawItem of items.split(",")) {
      const item = rawItem.trim();
      if (!item) continue;
      const parsed = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(item);
      if (!parsed) continue;
      const exportedName = parsed[2] ?? parsed[1];
      if (exportedName !== exportName) continue;
      if (fromPath !== undefined) {
        matches.push({ kind: "reexport", target: fromPath });
      } else {
        matches.push({ kind: "declaration" });
      }
    }
  }
  return matches;
}

function resolveRelativeModule(fromFile: string, target: string): string | null {
  if (!target || target.startsWith("/") || target.includes("\\")) return null;
  const parts = fromFile.split("/").slice(0, -1);
  for (const segment of target.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  const joined = parts.join("/");
  return isSafeRepoPath(joined) ? joined : null;
}

function candidateModulePaths(base: string): string[] {
  if (/\.[A-Za-z0-9]+$/.test(base)) return [base];
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
}

function extractPropsFromParams(params: string): { props: string[]; typeName: string | null } {
  const trimmed = params.trim();
  if (!trimmed) return { props: [], typeName: null };
  const typeMatch = /\bprops\s*:\s*([A-Za-z_$][\w$]*)/.exec(trimmed);
  if (typeMatch) return { props: [], typeName: typeMatch[1] ?? null };
  const destructured = /^\{([\s\S]*)\}/.exec(trimmed);
  if (destructured) {
    const body = destructured[1] ?? "";
    const props: string[] = [];
    for (const raw of body.split(",")) {
      const name = /^\s*\.{0,3}\s*([A-Za-z_$][\w$]*)/.exec(raw);
      if (name?.[1]) props.push(name[1]);
    }
    return { props, typeName: null };
  }
  return { props: [], typeName: null };
}

function extractPropNames(typeBody: string): string[] {
  const props: string[] = [];
  for (const raw of typeBody.split(/[;\n,]/)) {
    const segment = raw.trim();
    if (!segment) continue;
    const match = /^([A-Za-z_$][\w$]*)\??\s*:/.exec(segment);
    if (match?.[1]) props.push(match[1]);
  }
  return props;
}

function findPropsTypeBody(content: string, typeName: string): string | null {
  const name = escapeRegExp(typeName);
  const interfaceMatch = new RegExp(`\\binterface\\s+${name}\\b[^{]*\\{([^}]*)\\}`).exec(content);
  if (interfaceMatch) return interfaceMatch[1] ?? "";
  const typeMatch = new RegExp(`\\btype\\s+${name}\\b\\s*=\\s*\\{([^}]*)\\}`).exec(content);
  if (typeMatch) return typeMatch[1] ?? "";
  return null;
}

/**
 * Extract prop names for a component export. Supports:
 * - `export function Name(props: NameProps)` + `interface/type NameProps`
 * - `export const Name = (props: NameProps) => ...`
 * - inline destructuring with inline object type `({ label }: { label: string })`
 * Returns null when props cannot be determined (for example JS components).
 */
export function extractComponentProps(content: string, exportName: string): string[] | null {
  const name = escapeRegExp(exportName);
  const fnPattern = new RegExp(
    `\\bexport\\s+(?:default\\s+)?(?:async\\s+)?function\\s+${name}\\s*(?:<[^>]*>)?\\s*\\(([^)]*)\\)`,
  );
  let paramsText: string | null = null;
  const fnMatch = fnPattern.exec(content);
  if (fnMatch) {
    paramsText = fnMatch[1] ?? "";
  } else {
    const constPattern = new RegExp(
      `\\bexport\\s+(?:const|let|var)\\s+${name}\\b[^=]*=\\s*(?:\\(([^)]*)\\)|([A-Za-z_$][\\w$]*))`,
    );
    const constMatch = constPattern.exec(content);
    if (constMatch) {
      paramsText = constMatch[1] ?? constMatch[2] ?? "";
    }
  }
  if (paramsText === null) return null;

  const outer = extractPropsFromParams(paramsText);
  if (outer.typeName) {
    const body = findPropsTypeBody(content, outer.typeName);
    return body === null ? null : extractPropNames(body);
  }
  if (outer.props.length > 0) return outer.props;

  const inline = /\bprops\s*:\s*\{([^}]*)\}/.exec(paramsText);
  if (inline) return extractPropNames(inline[1] ?? "");
  return [];
}

interface SymbolResolution {
  path: string | null;
  content: string | null;
  declarationCount: number;
  ambiguous: boolean;
  missingPath: boolean;
  missingExport: boolean;
}

function resolveSymbol(
  repo: RepositoryReadAccess,
  initialPath: string,
  exportName: string,
  depth = 0,
): SymbolResolution {
  const content = repo.readFile(initialPath);
  if (content === null) {
    return {
      path: initialPath,
      content: null,
      declarationCount: 0,
      ambiguous: false,
      missingPath: true,
      missingExport: false,
    };
  }
  const matches = parseExportMatches(content, exportName);
  const declarations = matches.filter((m) => m.kind === "declaration");
  const reexports = matches.filter((m) => m.kind === "reexport");

  if (declarations.length + reexports.length > 1) {
    return {
      path: initialPath,
      content,
      declarationCount: declarations.length + reexports.length,
      ambiguous: true,
      missingPath: false,
      missingExport: false,
    };
  }
  if (declarations.length === 1) {
    return {
      path: initialPath,
      content,
      declarationCount: 1,
      ambiguous: false,
      missingPath: false,
      missingExport: false,
    };
  }
  if (reexports.length === 1) {
    if (depth >= 2) {
      return {
        path: initialPath,
        content,
        declarationCount: 1,
        ambiguous: true,
        missingPath: false,
        missingExport: false,
      };
    }
    const target = reexports[0]?.target;
    const base = target ? resolveRelativeModule(initialPath, target) : null;
    if (!base) {
      return {
        path: initialPath,
        content,
        declarationCount: 0,
        ambiguous: false,
        missingPath: true,
        missingExport: false,
      };
    }
    const nextPath = candidateModulePaths(base).find((p) => repo.readFile(p) !== null) ?? null;
    if (!nextPath) {
      return {
        path: base,
        content: null,
        declarationCount: 0,
        ambiguous: false,
        missingPath: true,
        missingExport: false,
      };
    }
    return resolveSymbol(repo, nextPath, exportName, depth + 1);
  }
  return {
    path: initialPath,
    content,
    declarationCount: 0,
    ambiguous: false,
    missingPath: false,
    missingExport: true,
  };
}

function emptySummary(designCount: number): MappingSummary {
  return {
    designIds: designCount,
    mapped: 0,
    valid: 0,
    stale: 0,
    missing: 0,
    ambiguous: 0,
    unmapped: 0,
  };
}

function statusFromIssues(issues: MappingIssue[]): MappingValidationStatus {
  if (issues.some((i) => i.code === "MAPPING_AMBIGUOUS" || i.code === "EXPORT_AMBIGUOUS")) {
    return "ambiguous";
  }
  if (
    issues.some(
      (i) => i.code === "PATH_MISSING" || i.code === "EXPORT_MISSING",
    )
  ) {
    return "missing";
  }
  if (issues.length > 0) return "stale";
  return "valid";
}

function validateSingleRecord(
  record: ComponentMappingRecord,
  repo: RepositoryReadAccess,
  currentRef: string,
  currentCommit: string,
): ValidatedComponentMapping {
  const issues: MappingIssue[] = [];
  const missingProps: string[] = [];
  let repositoryProps: string[] = [];
  let repositoryPath = record.path;

  if (!isSafeRepoPath(record.path)) {
    issues.push({
      code: "PATH_MISSING",
      message: `Mapping path '${record.path}' is not a safe repository path.`,
    });
  } else {
    const resolution = resolveSymbol(repo, record.path, record.exportName);
    if (resolution.missingPath) {
      issues.push({
        code: "PATH_MISSING",
        message: `Mapped path '${resolution.path ?? record.path}' does not exist in the repository.`,
      });
    } else if (resolution.ambiguous) {
      issues.push({
        code: "EXPORT_AMBIGUOUS",
        message: `Export '${record.exportName}' is ambiguous in '${record.path}' (${resolution.declarationCount} matches).`,
      });
    } else if (resolution.missingExport) {
      issues.push({
        code: "EXPORT_MISSING",
        message: `Export '${record.exportName}' was not found in '${record.path}'.`,
      });
    } else if (resolution.path !== null && resolution.content !== null) {
      repositoryPath = resolution.path;
      const foundProps = extractComponentProps(resolution.content, record.exportName);
      if (foundProps === null) {
        repositoryProps = [];
        if (record.props.length > 0) {
          issues.push({
            code: "PROPS_UNVERIFIED",
            message: `Props for '${record.exportName}' in '${repositoryPath}' could not be determined from source.`,
          });
        }
      } else {
        repositoryProps = foundProps;
        for (const prop of record.props) {
          if (!foundProps.includes(prop)) {
            missingProps.push(prop);
          }
        }
        if (missingProps.length > 0) {
          issues.push({
            code: "PROP_MISSING",
            message: `Mapped props missing from '${record.exportName}': ${missingProps.join(", ")}.`,
          });
        }
      }
    }
  }

  if (record.commit !== currentCommit) {
    issues.push({
      code: "MAPPING_STALE_COMMIT",
      message: `Outdated mapping: recorded commit '${record.commit}' does not match current commit '${currentCommit}'.`,
    });
  }
  if (record.ref !== currentRef) {
    issues.push({
      code: "MAPPING_STALE_REF",
      message: `Outdated mapping: recorded ref '${record.ref}' does not match current ref '${currentRef}'.`,
    });
  }

  const validationStatus = statusFromIssues(issues);
  return {
    designId: record.designId,
    repositoryPath,
    exportName: record.exportName,
    props: [...record.props],
    repositoryProps,
    missingProps,
    commit: record.commit,
    ref: record.ref,
    currentCommit,
    currentRef,
    validationStatus,
    issues,
  };
}

/**
 * Validate recorded mappings and build the mapping manifest.
 * Permission is checked before any repository method is called. If denied,
 * the result is blocked, not exposed and contains no mapping data.
 */
export function buildMappingManifest(input: BuildMappingManifestInput): MappingManifest {
  const generatedAt = new Date().toISOString();
  const designIds = Array.from(new Set(input.designIds));
  const resource = input.resourceId ?? "repository";
  const decision = input.permission.checkRead(resource);
  if (!decision.ok) {
    return {
      schema: "layouthero-component-mapping-v1",
      generatedAt,
      ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
      repository: null,
      status: "blocked",
      exposed: false,
      blockedReason: decision.reason,
      mappings: [],
      unmappedIds: [],
      summary: emptySummary(designIds.length),
      readOnly: true,
    };
  }

  const currentRef = input.repo.getRef();
  const currentCommit = input.repo.getCommit();
  const recordsByDesignId = new Map<string, ComponentMappingRecord[]>();
  for (const record of input.mappings) {
    const list = recordsByDesignId.get(record.designId) ?? [];
    list.push(record);
    recordsByDesignId.set(record.designId, list);
  }

  const mappings: ValidatedComponentMapping[] = [];
  const unmappedIds: string[] = [];
  const summary = emptySummary(designIds.length);

  for (const designId of designIds) {
    const records = recordsByDesignId.get(designId) ?? [];
    if (records.length === 0) {
      unmappedIds.push(designId);
      summary.unmapped += 1;
      continue;
    }
    summary.mapped += 1;
    if (records.length > 1) {
      const first = records[0]!;
      const alternatives = records.map((r) => ({
        repositoryPath: r.path,
        exportName: r.exportName,
      }));
      const issues: MappingIssue[] = [
        {
          code: "MAPPING_AMBIGUOUS",
          message: `Design ID '${designId}' has ${records.length} mapping candidates: ${alternatives
            .map((a) => `${a.repositoryPath}#${a.exportName}`)
            .join(", ")}.`,
        },
      ];
      if (first.commit !== currentCommit) {
        issues.push({
          code: "MAPPING_STALE_COMMIT",
          message: `Outdated mapping: recorded commit '${first.commit}' does not match current commit '${currentCommit}'.`,
        });
      }
      if (first.ref !== currentRef) {
        issues.push({
          code: "MAPPING_STALE_REF",
          message: `Outdated mapping: recorded ref '${first.ref}' does not match current ref '${currentRef}'.`,
        });
      }
      const entry: ValidatedComponentMapping = {
        designId,
        repositoryPath: first.path,
        exportName: first.exportName,
        props: [...first.props],
        repositoryProps: [],
        missingProps: [],
        commit: first.commit,
        ref: first.ref,
        currentCommit,
        currentRef,
        validationStatus: "ambiguous",
        issues,
        alternatives,
      };
      mappings.push(entry);
      summary.ambiguous += 1;
      continue;
    }
    const entry = validateSingleRecord(records[0]!, input.repo, currentRef, currentCommit);
    mappings.push(entry);
    summary[entry.validationStatus] += 1;
  }

  return {
    schema: "layouthero-component-mapping-v1",
    generatedAt,
    ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
    repository: { ref: currentRef, commit: currentCommit },
    status: "ready",
    exposed: true,
    mappings,
    unmappedIds,
    summary,
    readOnly: true,
  };
}
