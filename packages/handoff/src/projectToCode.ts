// Project to existing code — AI16 (M6-06).
// Selects components indicated by the design (component_ref instances) and
// maps them to existing repository components through the C6-04 mapping.
// Respects detected target-repo conventions (path aliases, quotes, semicolons),
// generates a scoped patch that imports the existing component instead of
// creating a second implementation, and blocks before any write when a
// required component parameter is missing or the mapping is not valid.

import path from "node:path";
import type { Document } from "@layouthero/core";
import {
  buildMappingManifest,
  extractComponentProps,
  isSafeRepoPath,
  type ComponentMappingRecord,
  type MappingPermissionGate,
  type RepositoryReadAccess,
} from "./mapping";
import {
  createHandoffProposal,
  type HandoffFileChange,
  type HandoffProposal,
} from "./gitHandoff";

export interface RepoConventions {
  quote_style: "\"" | "'";
  semicolons: boolean;
  path_alias: { prefix: string; replacement: string } | null;
  import_extension: "" | ".js";
}

export interface DesignComponentUsage {
  usage_id: string;
  design_id: string;
  props: Record<string, unknown>;
}

export interface ComponentPropContract {
  name: string;
  required: boolean;
}

export type ProjectToCodeBlockCode =
  | "NO_COMPONENT_USAGES"
  | "READ_PERMISSION_DENIED"
  | "UNMAPPED_COMPONENT"
  | "COMPONENT_MAPPING_NOT_VALID"
  | "PROP_CONTRACT_UNVERIFIED"
  | "MISSING_REQUIRED_PROP"
  | "UNKNOWN_COMPONENT_PROP"
  | "INVALID_PROP_VALUE"
  | "PAGE_NOT_FOUND"
  | "TARGET_SYMBOL_EXISTS"
  | "INVALID_INPUT";

export interface ProjectToCodeResolvedComponent {
  usage_id: string;
  design_id: string;
  export_name: string;
  repository_path: string;
  import_specifier: string;
  props: Record<string, unknown>;
  required_props: string[];
  received_props: string[];
}

export interface ProjectToCodeSuccess {
  ok: true;
  schema: "layouthero.project-to-code.v1";
  components: ProjectToCodeResolvedComponent[];
  conventions: RepoConventions;
  files: HandoffFileChange[];
  patch: string;
  patch_digest: string;
  proposal: HandoffProposal;
  reused_existing_components: string[];
  created_component_files: [];
}

export interface ProjectToCodeBlocked {
  ok: false;
  schema: "layouthero.project-to-code.v1";
  code: ProjectToCodeBlockCode;
  message: string;
  details?: Record<string, unknown>;
  files: [];
  patch: null;
  written: false;
}

export type ProjectToCodeResult = ProjectToCodeSuccess | ProjectToCodeBlocked;

export interface ProjectToCodeInput {
  document: Document;
  page_id?: string;
  usages?: DesignComponentUsage[];
  mappings: readonly ComponentMappingRecord[];
  repo: RepositoryReadAccess;
  permission: MappingPermissionGate;
  resource_id?: string;
  target_path: string;
  conventions?: Partial<RepoConventions>;
  /**
   * Write a JSX component with this name instead of `renderDesignPage(): string`. The target must be a
   * `.tsx` file and may be new.
   */
  jsx_component?: string;
  proposal: {
    id: string;
    task_id: string;
    base_branch: string;
    base_commit: string;
    target_branch: string;
    commit_message?: string;
  };
}

function blocked(
  code: ProjectToCodeBlockCode,
  message: string,
  details?: Record<string, unknown>,
): ProjectToCodeBlocked {
  return {
    ok: false,
    schema: "layouthero.project-to-code.v1",
    code,
    message,
    ...(details !== undefined ? { details } : {}),
    files: [],
    patch: null,
    written: false,
  };
}

/** Extract component instances (component_ref) from the design document as usages. */
export function extractDesignComponentUsages(
  document: Document,
  pageId?: string,
): DesignComponentUsage[] {
  const usages: DesignComponentUsage[] = [];
  for (const page of document.manifest.pages) {
    if (pageId !== undefined && page.id.value !== pageId) continue;
    for (const node of page.nodes) {
      if (!node.component_ref) continue;
      const props: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(node.overrides ?? {})) {
        props[key] = value;
      }
      if (node.text && "characters" in node.text && node.text.characters.length > 0) {
        if (!("label" in props)) props.label = String(node.text.characters);
      }
      usages.push({
        usage_id: node.id.value,
        design_id: node.component_ref.value,
        props,
      });
    }
  }
  return usages.sort((a, b) => a.usage_id.localeCompare(b.usage_id));
}

function stripJsonComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/[^\n]*/g, "$1");
}

function detectAlias(repo: RepositoryReadAccess): RepoConventions["path_alias"] {
  const tsconfig = repo.readFile("tsconfig.json");
  if (!tsconfig) return null;
  try {
    const parsed = JSON.parse(stripJsonComments(tsconfig)) as {
      compilerOptions?: { paths?: Record<string, unknown> };
    };
    const paths = parsed.compilerOptions?.paths;
    if (!paths) return null;
    for (const [key, rawValue] of Object.entries(paths)) {
      if (!key.endsWith("/*") || !Array.isArray(rawValue)) continue;
      const first = rawValue[0];
      if (typeof first !== "string" || !first.endsWith("/*")) continue;
      const replacement = first.slice(0, -2).replace(/^\.\//, "");
      return {
        prefix: key.slice(0, -1),
        replacement: replacement.length > 0 ? `${replacement}/` : "",
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** Detect target repository conventions from tsconfig paths and existing source style. */
export function detectRepoConventions(
  repo: RepositoryReadAccess,
  targetPath?: string,
  overrides: Partial<RepoConventions> = {},
): RepoConventions {
  const alias = overrides.path_alias !== undefined ? overrides.path_alias : detectAlias(repo);
  const files = repo.listFiles().filter((file) => /\.(ts|tsx|js|jsx)$/.test(file));
  const candidates: string[] = [];
  if (targetPath) candidates.push(targetPath);
  for (const file of files.sort()) {
    if (!candidates.includes(file)) candidates.push(file);
  }
  let doubleQuotes = 0;
  let singleQuotes = 0;
  let withSemicolon = 0;
  let withoutSemicolon = 0;
  let usesJsExtension = false;
  for (const file of candidates) {
    const content = repo.readFile(file);
    if (!content) continue;
    for (const match of content.matchAll(/\bfrom\s+(["'])([^"']+)\1/g)) {
      if (match[1] === "\"") doubleQuotes += 1;
      else singleQuotes += 1;
      if (match[2]!.endsWith(".js")) usesJsExtension = true;
    }
    for (const match of content.matchAll(/^\s*import\s+[^\n]+$/gm)) {
      if (match[0].trimEnd().endsWith(";")) withSemicolon += 1;
      else withoutSemicolon += 1;
    }
  }
  const quoteStyle: "\"" | "'" =
    overrides.quote_style ?? (singleQuotes > doubleQuotes ? "'" : "\"");
  const semicolons =
    overrides.semicolons ??
    (withSemicolon === 0 && withoutSemicolon === 0
      ? true
      : withSemicolon >= withoutSemicolon);
  const importExtension: "" | ".js" =
    overrides.import_extension ?? (usesJsExtension ? ".js" : "");
  return {
    quote_style: quoteStyle,
    semicolons,
    path_alias: alias,
    import_extension: importExtension,
  };
}

function parseTypeBodyProps(body: string): ComponentPropContract[] {
  const props: ComponentPropContract[] = [];
  for (const raw of body.split(/[;\n]/)) {
    const segment = raw.trim();
    if (!segment) continue;
    const match = /^(?:readonly\s+)?([A-Za-z_$][\w$]*)(\?)?\s*:/.exec(segment);
    if (!match) continue;
    props.push({ name: match[1]!, required: match[2] !== "?" });
  }
  return props;
}

function findTypeBody(content: string, typeName: string): string | null {
  const escaped = typeName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const interfaceMatch = new RegExp(`\\binterface\\s+${escaped}\\b[^{]*\\{([^}]*)\\}`).exec(content);
  if (interfaceMatch) return interfaceMatch[1] ?? "";
  const typeMatch = new RegExp(`\\btype\\s+${escaped}\\b\\s*=\\s*\\{([^}]*)\\}`).exec(content);
  if (typeMatch) return typeMatch[1] ?? "";
  return null;
}

/** Parse required/optional props from a TypeScript component's exported signature and props type. */
export function parseComponentPropContract(
  content: string,
  exportName: string,
): ComponentPropContract[] | null {
  const escaped = exportName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const fnPattern = new RegExp(
    `\\bexport\\s+(?:default\\s+)?(?:async\\s+)?function\\s+${escaped}\\s*(?:<[^>]*>)?\\s*\\(([^)]*)\\)`,
  );
  let params: string | null = null;
  const fnMatch = fnPattern.exec(content);
  if (fnMatch) {
    params = fnMatch[1] ?? "";
  } else {
    const constPattern = new RegExp(
      `\\bexport\\s+(?:const|let|var)\\s+${escaped}\\b[^=]*=\\s*\\(([^)]*)\\)`,
    );
    const constMatch = constPattern.exec(content);
    if (constMatch) params = constMatch[1] ?? "";
  }
  if (params === null) return null;
  const trimmed = params.trim();
  if (!trimmed) return [];

  // `({ label, tone }: ButtonProps)`: the type says what is required, a missing default does not.
  const annotated = /\}\s*:\s*([A-Za-z_$][\w$]*)\s*$/.exec(trimmed);
  const annotatedBody = trimmed.startsWith("{") && annotated ? findTypeBody(content, annotated[1]!) : null;
  if (annotatedBody !== null) return parseTypeBodyProps(annotatedBody);
  const destructured = /^\{([\s\S]*)\}/.exec(trimmed);
  if (destructured) {
    const out: ComponentPropContract[] = [];
    for (const raw of (destructured[1] ?? "").split(",")) {
      const segment = raw.trim();
      if (!segment) continue;
      const match = /^([A-Za-z_$][\w$]*)(\s*=\s*[\s\S]+)?(?:\s*:\s*[\s\S]+)?$/.exec(segment);
      if (!match) continue;
      out.push({ name: match[1]!, required: match[2] === undefined });
    }
    return out;
  }
  const typed = /\bprops\s*:\s*([A-Za-z_$][\w$]*)/.exec(trimmed);
  if (typed) {
    const body = findTypeBody(content, typed[1]!);
    return body === null ? null : parseTypeBodyProps(body);
  }
  const inline = /\bprops\s*:\s*\{([^}]*)\}/.exec(trimmed);
  if (inline) return parseTypeBodyProps(inline[1] ?? "");
  return null;
}

function quoteString(value: string, quote: "\"" | "'"): string {
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
    .replace(quote === "'" ? /'/g : /"/g, quote === "'" ? "\\'" : "\\\"");
  return `${quote}${escaped}${quote}`;
}

function literalValue(value: unknown, conventions: RepoConventions): string | null {
  if (typeof value === "string") return quoteString(value, conventions.quote_style);
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return null;
}

function moduleSpecifier(
  fromFile: string,
  targetPath: string,
  conventions: RepoConventions,
): string {
  const stripped = targetPath.replace(/\.(ts|tsx|js|jsx)$/, "");
  const alias = conventions.path_alias;
  if (alias && alias.replacement.length > 0 && stripped.startsWith(alias.replacement)) {
    return `${alias.prefix}${stripped.slice(alias.replacement.length)}${conventions.import_extension}`;
  }
  const relative = path.posix.relative(path.posix.dirname(fromFile), stripped);
  const prefixed = relative.startsWith(".") ? relative : `./${relative}`;
  return `${prefixed}${conventions.import_extension}`;
}

/** `label="Buy now"` where JSX reads the text as it is, else `label={"…"}`. */
function jsxAttribute(name: string, value: unknown, conventions: RepoConventions): string {
  if (value === true) return name;
  if (typeof value === "string" && /^[^"&{}<>\\\p{C}]*$/u.test(value)) return `${name}="${value}"`;
  return `${name}={${literalValue(value, conventions)!}}`;
}

/** Names a module already imports, with the module they come from. */
function importedNames(content: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const match of content.matchAll(/^\s*import\s+(?:type\s+)?([^;'"]+?)\s+from\s+["']([^"']+)["']/gm)) {
    for (const part of match[1]!.replace(/[{}]/g, ",").split(",")) {
      const local = part.trim().split(/\s+as\s+/).pop()!.replace(/^type\s+/, "");
      if (local) names.set(local, match[2]!);
    }
  }
  return names;
}

function declares(content: string, name: string): boolean {
  return new RegExp(`\\b(?:function|const|let|var|class|enum)\\s+${name.replace(/\$/g, "\\$")}(?![\\w$])`).test(content);
}

/** The target page with a JSX component added at its end and the imports it needs after any directive. */
function jsxPage(
  before: string,
  name: string,
  components: readonly ProjectToCodeResolvedComponent[],
  conventions: RepoConventions,
): { after: string } | { clash: string } {
  const present = importedNames(before);
  const wanted = new Map<string, string>();
  for (const component of components) {
    const local = component.export_name;
    const from = present.get(local) ?? wanted.get(local);
    if (local === name || declares(before, local) || (from !== undefined && from !== component.import_specifier)) return { clash: local };
    if (!present.has(local)) wanted.set(local, component.import_specifier);
  }
  if (present.has(name) || declares(before, name)) return { clash: name };

  const end = conventions.semicolons ? ";" : "";
  const newline = before.includes("\r\n") ? "\r\n" : "\n";
  const specifiers = [...new Set(wanted.values())].sort();
  const imports = specifiers.map((specifier) => {
    const names = [...wanted].filter(([, from]) => from === specifier).map(([local]) => local).sort();
    return `import { ${names.join(", ")} } from ${quoteString(specifier, conventions.quote_style)}${end}${newline}`;
  });
  const elements = components.map((component) => {
    const attributes = Object.keys(component.props).sort().map((key) => ` ${jsxAttribute(key, component.props[key], conventions)}`);
    return `      <${component.export_name}${attributes.join("")} />`;
  });
  const lines = [`export function ${name}() {`, "  return (", "    <>", ...elements, "    </>", `  )${end}`, "}", ""];
  // "use client" and the like only count as the first statement of a file.
  const directives = /^\uFEFF?(?:\s*(?:"use \w+"|'use \w+')\s*;?[^\S\n]*(?:\n|$))*/.exec(before)![0];
  const rest = before.slice(directives.length);
  const gap = rest === "" ? "" : rest.endsWith("\n") ? newline : newline + newline;
  const head = directives !== "" && !directives.endsWith("\n") ? directives + newline : directives;
  const spacer = rest === "" && imports.length > 0 ? newline : "";
  return { after: `${head}${imports.join("")}${spacer}${rest}${gap}${lines.join(newline)}` };
}

/**
 * Generate a code patch for the design page in an existing repository.
 * Returns blocked (with no files or patch) before any write when validation fails.
 */
export function projectToCode(input: ProjectToCodeInput): ProjectToCodeResult {
  const jsx = input.jsx_component;
  if (jsx !== undefined && (!input.target_path.endsWith(".tsx") || !/^[A-Z][A-Za-z0-9_$]*$/.test(jsx))) {
    return blocked("INVALID_INPUT", `A JSX component needs a .tsx target and a name that starts with a capital letter, not "${jsx}" in "${input.target_path}".`);
  }
  if (!isSafeRepoPath(input.target_path) || !/\.(ts|tsx)$/.test(input.target_path)) {
    return blocked(
      "INVALID_INPUT",
      `Target page path "${input.target_path}" must be a safe .ts/.tsx repository path.`,
    );
  }
  const before = input.repo.readFile(input.target_path);
  if (before === null && jsx === undefined) {
    return blocked("PAGE_NOT_FOUND", `Target page "${input.target_path}" does not exist in the repository.`);
  }
  const usages =
    input.usages !== undefined
      ? [...input.usages]
      : extractDesignComponentUsages(input.document, input.page_id);
  if (usages.length === 0) {
    return blocked("NO_COMPONENT_USAGES", "The design page has no component instances to map.");
  }

  const designIds = Array.from(new Set(usages.map((usage) => usage.design_id))).sort();
  const manifest = buildMappingManifest({
    documentId: input.document.manifest.document_id.value,
    designIds,
    mappings: input.mappings,
    repo: input.repo,
    permission: input.permission,
    ...(input.resource_id !== undefined ? { resourceId: input.resource_id } : {}),
  });
  if (manifest.status === "blocked" || !manifest.exposed) {
    return blocked(
      "READ_PERMISSION_DENIED",
      manifest.blockedReason ?? "Repository read permission was denied.",
    );
  }

  const conventions = detectRepoConventions(input.repo, input.target_path, input.conventions);
  const resolved: ProjectToCodeResolvedComponent[] = [];
  const missingRequired: Array<{
    usage_id: string;
    design_id: string;
    export_name: string;
    prop: string;
  }> = [];
  const unknownProps: Array<{ usage_id: string; export_name: string; prop: string }> = [];
  const invalidProps: Array<{ usage_id: string; export_name: string; prop: string; reason: string }> = [];

  for (const usage of usages) {
    const mapping = manifest.mappings.find((entry) => entry.designId === usage.design_id);
    if (!mapping) {
      return blocked("UNMAPPED_COMPONENT", `Design component "${usage.design_id}" has no repository mapping.`, {
        design_id: usage.design_id,
        usage_id: usage.usage_id,
        unmapped_ids: manifest.unmappedIds,
      });
    }
    if (mapping.validationStatus !== "valid") {
      return blocked(
        "COMPONENT_MAPPING_NOT_VALID",
        `Mapping for "${usage.design_id}" is ${mapping.validationStatus}: ${mapping.issues.map((issue) => issue.code).join(", ")}.`,
        {
          design_id: usage.design_id,
          validation_status: mapping.validationStatus,
          issues: mapping.issues,
        },
      );
    }
    const content = input.repo.readFile(mapping.repositoryPath);
    if (content === null) {
      return blocked(
        "COMPONENT_MAPPING_NOT_VALID",
        `Mapped repository file "${mapping.repositoryPath}" cannot be read.`,
      );
    }
    const contract = parseComponentPropContract(content, mapping.exportName);
    const extracted = extractComponentProps(content, mapping.exportName);
    if (contract === null || extracted === null) {
      return blocked(
        "PROP_CONTRACT_UNVERIFIED",
        `Component props for "${mapping.exportName}" in "${mapping.repositoryPath}" cannot be determined from source.`,
        { design_id: usage.design_id, export_name: mapping.exportName, path: mapping.repositoryPath },
      );
    }
    const contractNames = contract.map((entry) => entry.name);
    for (const key of Object.keys(usage.props)) {
      if (!contractNames.includes(key)) {
        unknownProps.push({ usage_id: usage.usage_id, export_name: mapping.exportName, prop: key });
      }
    }
    for (const entry of contract) {
      if (!entry.required) continue;
      const value = usage.props[entry.name];
      if (value === undefined || value === null) {
        missingRequired.push({
          usage_id: usage.usage_id,
          design_id: usage.design_id,
          export_name: mapping.exportName,
          prop: entry.name,
        });
      }
    }
    for (const [key, value] of Object.entries(usage.props)) {
      if (contractNames.includes(key) && literalValue(value, conventions) === null) {
        invalidProps.push({
          usage_id: usage.usage_id,
          export_name: mapping.exportName,
          prop: key,
          reason: `Unsupported value type for prop "${key}".`,
        });
      } else if (contractNames.includes(key) && (value === undefined || value === null)) {
        invalidProps.push({
          usage_id: usage.usage_id,
          export_name: mapping.exportName,
          prop: key,
          reason: `Prop "${key}" has no serializable value.`,
        });
      }
    }
    resolved.push({
      usage_id: usage.usage_id,
      design_id: usage.design_id,
      export_name: mapping.exportName,
      repository_path: mapping.repositoryPath,
      import_specifier: moduleSpecifier(input.target_path, mapping.repositoryPath, conventions),
      props: { ...usage.props },
      required_props: contract.filter((entry) => entry.required).map((entry) => entry.name),
      received_props: Object.keys(usage.props).sort(),
    });
  }

  if (missingRequired.length > 0) {
    return blocked(
      "MISSING_REQUIRED_PROP",
      `Missing required component prop(s): ${missingRequired
        .map((entry) => `${entry.export_name}.${entry.prop}`)
        .join(", ")}. Change stopped before any write.`,
      { missing: missingRequired },
    );
  }
  if (unknownProps.length > 0) {
    return blocked(
      "UNKNOWN_COMPONENT_PROP",
      `Design passes unknown component prop(s): ${unknownProps
        .map((entry) => `${entry.export_name}.${entry.prop}`)
        .join(", ")}. Change stopped before any write.`,
      { unknown: unknownProps },
    );
  }
  if (invalidProps.length > 0) {
    return blocked(
      "INVALID_PROP_VALUE",
      `Invalid component prop value(s): ${invalidProps
        .map((entry) => `${entry.export_name}.${entry.prop}`)
        .join(", ")}. Change stopped before any write.`,
      { invalid: invalidProps },
    );
  }

  const finish = (after: string): ProjectToCodeSuccess => {
    const files: HandoffFileChange[] = [{ path: input.target_path, before, after }];
    const proposal = createHandoffProposal({
      id: input.proposal.id,
      taskId: input.proposal.task_id,
      baseBranch: input.proposal.base_branch,
      baseCommit: input.proposal.base_commit,
      targetBranch: input.proposal.target_branch,
      files,
      ...(input.proposal.commit_message ? { commitMessage: input.proposal.commit_message } : {}),
    });
    return {
      ok: true,
      schema: "layouthero.project-to-code.v1",
      components: resolved,
      conventions,
      files,
      patch: proposal.patch,
      patch_digest: proposal.patchDigest,
      proposal,
      reused_existing_components: Array.from(
        new Set(resolved.map((component) => `${component.repository_path}#${component.export_name}`)),
      ).sort(),
      created_component_files: [],
    };
  };

  if (jsx !== undefined) {
    const page = jsxPage(before ?? "", jsx, resolved, conventions);
    if ("clash" in page) {
      return blocked("TARGET_SYMBOL_EXISTS", `The name "${page.clash}" is already used in "${input.target_path}" or by another component of the design.`);
    }
    return finish(page.after);
  }
  if (before === null) return blocked("PAGE_NOT_FOUND", `Target page "${input.target_path}" does not exist in the repository.`);
  if (before.includes("function renderDesignPage")) {
    return blocked(
      "TARGET_SYMBOL_EXISTS",
      `Target page "${input.target_path}" already exports renderDesignPage.`,
    );
  }

  const importsBySpecifier = new Map<string, string[]>();
  for (const component of resolved) {
    const names = importsBySpecifier.get(component.import_specifier) ?? [];
    if (!names.includes(component.export_name)) names.push(component.export_name);
    importsBySpecifier.set(component.import_specifier, names);
  }
  const importLines = Array.from(importsBySpecifier.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([specifier, names]) => {
      const line = `import { ${names.sort().join(", ")} } from ${quoteString(specifier, conventions.quote_style)}`;
      return conventions.semicolons ? `${line};` : line;
    })
    .filter((line) => !before.includes(line));

  const callExpressions = resolved.map((component) => {
    const props = Object.keys(component.props)
      .sort()
      .map((key) => {
        const literal = literalValue(component.props[key], conventions);
        return `${key}: ${literal!}`;
      });
    return `${component.export_name}({ ${props.join(", ")} })`;
  });
  const returnLine = `  return [${callExpressions.join(", ")}].join("");`;
  const functionLines = [
    `export function renderDesignPage(): string {`,
    conventions.semicolons ? returnLine : returnLine.replace(/;$/, ""),
    `}`,
  ];
  const added = [
    ...(importLines.length > 0 ? [...importLines, ""] : []),
    ...functionLines,
  ].join("\n");
  const after = `${added}\n\n${before}`.replace(/\n{3,}/g, "\n\n");
  if (after === before) {
    return blocked("INVALID_INPUT", "Generated code did not change the target page.");
  }

  return finish(after);
}
