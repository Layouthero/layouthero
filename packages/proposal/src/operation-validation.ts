// Versioned operation validation — AI06.
// Accepts only a versioned list of typed commands with explicit field checks
// and limits. Validation is all-or-nothing: one invalid command (for example
// targeting a foreign document) rejects the whole batch. Errors report the
// command index and reason. Command text is never evaluated or executed.

import {
  OVERRIDABLE_PROPERTIES,
  breakpointsError,
  gridCellError,
  gridSpanError,
  gridTracksError,
  layoutItemSetError,
  placementError,
  sizeModesForPlacement,
  validateLayoutInput,
  textOperationIssue,
  widthOverrideSetError,
  type Operation,
  type Placement,
} from "@layouthero/core";

export const OPERATION_COMMAND_SCHEMA_VERSION = "1" as const;

export type SupportedSchemaVersion = typeof OPERATION_COMMAND_SCHEMA_VERSION;

export type OperationKind =
  | "CreatePage"
  | "RenamePage"
  | "SetPageCanvas"
  | "SetFallbackFonts"
  | "SetAnimatedPictures"
  | "DuplicatePage"
  | "MoveNodeToPage"
  | "CreateNode"
  | "UpdateNode"
  | "FormatText"
  | "SetTextRuns"
  | "FormatList"
  | "SwapIcon"
  | "SetIconStyle"
  | "MoveNode"
  | "DeleteNode"
  | "SetLayout"
  | "SetPlacement"
  | "SetGridSpan"
  | "SetGridCell"
  | "SetLayoutItem"
  | "DefineBreakpoint"
  | "SetWidthOverride"
  | "ClearWidthOverride"
  | "SetStyle"
  | "CreateToken"
  | "UpdateToken"
  | "DeleteToken"
  | "CreateTokenCollection"
  | "UpdateTokenCollection"
  | "DeleteTokenCollection"
  | "MoveTokenCollection"
  | "MoveTokens"
  | "SetArtworkTheme"
  | "SetLanguage"
  | "BindToken"
  | "BindItemToken"
  | "CreateComponent"
  | "UpdateComponent"
  | "DeleteComponent"
  | "CreateComponentSet"
  | "UpdateComponentSet"
  | "DeleteComponentSet"
  | "CreateInstance"
  | "SetOverride"
  | "ResetOverride"
  | "SetInstanceVariant"
  | "DetachInstance"
  | "AddProjectFont"
  | "RemoveProjectFont"
  | "SetProjectFontLicense"
  | "CreateStyle"
  | "UpdateStyle"
  | "DeleteStyle"
  | "MoveStyle"
  | "SetPageModes"
  | "AddGuide"
  | "UpdateGuide"
  | "RemoveGuide";

export const OPERATION_COMMAND_LIST: Record<SupportedSchemaVersion, readonly OperationKind[]> = {
  "1": [
    "CreatePage",
    "RenamePage",
    "SetPageCanvas",
    "SetFallbackFonts",
    "SetAnimatedPictures",
    "DuplicatePage",
    "MoveNodeToPage",
    "CreateNode",
    "UpdateNode",
    "FormatText",
    "SetTextRuns",
    "FormatList",
    "SwapIcon",
    "SetIconStyle",
    "MoveNode",
    "DeleteNode",
    "SetLayout",
    "SetPlacement",
    "SetGridSpan",
    "SetGridCell",
    "SetLayoutItem",
    "DefineBreakpoint",
    "SetWidthOverride",
    "ClearWidthOverride",
    "SetStyle",
    "CreateToken",
    "UpdateToken",
    "DeleteToken",
    "CreateTokenCollection",
    "UpdateTokenCollection",
    "DeleteTokenCollection",
    "MoveTokenCollection",
    "MoveTokens",
    "SetArtworkTheme",
    "SetLanguage",
    "BindToken",
    "BindItemToken",
    "CreateComponent",
    "UpdateComponent",
    "DeleteComponent",
    "CreateComponentSet",
    "UpdateComponentSet",
    "DeleteComponentSet",
    "CreateInstance",
    "SetOverride",
    "ResetOverride",
    "SetInstanceVariant",
    "DetachInstance",
    "AddProjectFont",
    "RemoveProjectFont",
    "SetProjectFontLicense",
    "CreateStyle",
    "UpdateStyle",
    "DeleteStyle",
    "MoveStyle",
    "SetPageModes",
    "AddGuide",
    "UpdateGuide",
    "RemoveGuide",
  ],
};

const REQUIRED_FIELDS: Record<OperationKind, readonly string[]> = {
  CreatePage: ["id", "name"],
  RenamePage: ["id", "name"],
  SetPageCanvas: ["id", "color"],
  // Each switch is optional; the command refuses one that names neither.
  SetFallbackFonts: [],
  SetAnimatedPictures: [],
  DuplicatePage: ["id", "new_id", "name"],
  MoveNodeToPage: ["id", "page_id"],
  CreateNode: ["node"],
  UpdateNode: ["id", "patch"],
  FormatText: ["id", "start", "end", "format"],
  SetTextRuns: ["id", "runs"],
  FormatList: ["id", "from", "to", "list"],
  SwapIcon: ["id", "drawing"],
  SetIconStyle: ["id", "style"],
  MoveNode: ["id", "parent_id"],
  DeleteNode: ["id"],
  SetLayout: ["id", "layout"],
  SetPlacement: ["id", "placement"],
  SetGridSpan: ["id", "grid_span"],
  SetGridCell: ["id", "grid_cell"],
  SetLayoutItem: ["id", "set"],
  DefineBreakpoint: ["breakpoint"],
  SetWidthOverride: ["id", "range_ids", "set"],
  ClearWidthOverride: ["id", "range_ids"],
  SetStyle: ["id", "paint"],
  CreateToken: ["token"],
  UpdateToken: ["id", "patch"],
  DeleteToken: ["id"],
  CreateTokenCollection: ["collection"],
  UpdateTokenCollection: ["id", "patch"],
  DeleteTokenCollection: ["id"],
  MoveTokenCollection: ["id", "before"],
  MoveTokens: ["ids", "before"],
  SetArtworkTheme: ["theme"],
  SetLanguage: ["language"],
  BindToken: ["node_id", "property", "token_id"],
  BindItemToken: ["node_id", "list", "item", "property", "token_id"],
  CreateComponent: ["component"],
  UpdateComponent: ["id", "patch"],
  DeleteComponent: ["id"],
  CreateComponentSet: ["set"],
  UpdateComponentSet: ["id", "patch"],
  DeleteComponentSet: ["id"],
  CreateInstance: ["id", "component_id"],
  SetOverride: ["instance_id", "key", "value"],
  ResetOverride: ["instance_id"],
  SetInstanceVariant: ["instance_id", "variant"],
  DetachInstance: ["instance_id"],
  AddProjectFont: ["font"],
  RemoveProjectFont: ["sha256"],
  SetProjectFontLicense: ["sha256", "license"],
  CreateStyle: ["style"],
  UpdateStyle: ["id", "patch"],
  DeleteStyle: ["id"],
  MoveStyle: ["id", "index"],
  SetPageModes: ["id", "modes"],
  AddGuide: ["page_id", "guide"],
  UpdateGuide: ["page_id", "id"],
  RemoveGuide: ["page_id", "id"],
};

/** Fields a command may leave out; checked like the required ones when it gives them. */
const OPTIONAL_FIELDS: Partial<Record<OperationKind, readonly string[]>> = {
  MoveNodeToPage: ["with", "drawn", "remove_links"],
};

export interface OperationValidationLimits {
  max_commands: number;
  max_string_length: number;
  max_coordinate: number;
  max_collection_items: number;
  max_depth: number;
}

export const DEFAULT_OPERATION_VALIDATION_LIMITS: OperationValidationLimits = {
  max_commands: 100,
  max_string_length: 500,
  max_coordinate: 1_000_000,
  max_collection_items: 500,
  max_depth: 16,
};

export interface OperationValidationIssue {
  /** Index in the command list, or null for a batch-level issue. */
  index: number | null;
  code: string;
  reason: string;
  path?: string;
  command_id?: string;
}

export interface OperationValidationOptions {
  expected_document_id?: string;
  limits?: Partial<OperationValidationLimits>;
}

export type OperationValidationResult =
  | {
      ok: true;
      schema_version: SupportedSchemaVersion;
      document_id: string;
      operations: Operation[];
      command_ids: Array<string | null>;
      issues: [];
    }
  | {
      ok: false;
      error: {
        code: "OPERATION_BATCH_REJECTED";
        message: string;
        issues: OperationValidationIssue[];
        rejected_all: true;
        accepted_count: 0;
      };
    };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIdObject(value: unknown): value is { value: string } {
  return (
    isPlainObject(value) &&
    typeof value["value"] === "string" &&
    value["value"].length >= 1 &&
    value["value"].length <= 128
  );
}

function isOperationKind(kind: unknown): kind is OperationKind {
  return (
    typeof kind === "string" &&
    (OPERATION_COMMAND_LIST[OPERATION_COMMAND_SCHEMA_VERSION] as readonly string[]).includes(kind)
  );
}

function forbiddenKeys(value: unknown, path: string, index: number, commandId: string | undefined, issues: OperationValidationIssue[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, i) => forbiddenKeys(item, `${path}[${i}]`, index, commandId, issues));
    return;
  }
  if (!isPlainObject(value)) return;
  for (const key of Object.keys(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      issues.push({
        index,
        code: "UNSUPPORTED_KEY",
        reason: `Key "${key}" is not allowed in command data.`,
        path: path ? `${path}.${key}` : key,
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
      continue;
    }
    forbiddenKeys(value[key], path ? `${path}.${key}` : key, index, commandId, issues);
  }
}

function walkLimits(
  value: unknown,
  path: string,
  depth: number,
  index: number,
  commandId: string | undefined,
  limits: OperationValidationLimits,
  issues: OperationValidationIssue[],
  seen: WeakSet<object>,
): void {
  if (issues.length > 50) return;
  if (depth > limits.max_depth) {
    issues.push({
      index,
      code: "DEPTH_EXCEEDED",
      reason: `Command data exceeds max depth ${limits.max_depth}.`,
      path,
      ...(commandId !== undefined ? { command_id: commandId } : {}),
    });
    return;
  }
  if (typeof value === "string") {
    if (value.length > limits.max_string_length) {
      issues.push({
        index,
        code: "STRING_TOO_LONG",
        reason: `String length ${value.length} exceeds limit ${limits.max_string_length}.`,
        path,
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
    }
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      issues.push({
        index,
        code: "NON_FINITE_NUMBER",
        reason: "Number must be finite.",
        path,
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
    } else if (Math.abs(value) > limits.max_coordinate) {
      issues.push({
        index,
        code: "COORDINATE_OUT_OF_RANGE",
        reason: `Number ${value} exceeds coordinate limit ${limits.max_coordinate}.`,
        path,
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
    }
    return;
  }
  if (typeof value === "bigint" || typeof value === "function" || typeof value === "symbol") {
    issues.push({
      index,
      code: "INVALID_VALUE_TYPE",
      reason: `Unsupported value type ${typeof value}; commands must be plain data.`,
      path,
      ...(commandId !== undefined ? { command_id: commandId } : {}),
    });
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > limits.max_collection_items) {
      issues.push({
        index,
        code: "COLLECTION_TOO_LARGE",
        reason: `Array length ${value.length} exceeds limit ${limits.max_collection_items}.`,
        path,
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
    }
    value.forEach((item, i) =>
      walkLimits(item, `${path}[${i}]`, depth + 1, index, commandId, limits, issues, seen),
    );
    return;
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) {
      issues.push({
        index,
        code: "CIRCULAR_REFERENCE",
        reason: "Command data must not contain circular references.",
        path,
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
      return;
    }
    seen.add(value);
    for (const [key, child] of Object.entries(value)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      walkLimits(child, `${path}.${key}`, depth + 1, index, commandId, limits, issues, seen);
    }
    return;
  }
  // null / undefined are JSON-safe.
}

function validateFieldType(
  field: string,
  value: unknown,
  basePath: string,
  index: number,
  commandId: string | undefined,
  kind: string,
): OperationValidationIssue | null {
  const issue = (path: string, reason: string): OperationValidationIssue => ({
    index,
    code: "INVALID_FIELD_TYPE",
    reason,
    path: `${basePath}.${path}`,
    ...(commandId !== undefined ? { command_id: commandId } : {}),
  });

  if (field === "with") {
    return Array.isArray(value) && value.every(isIdObject) ? null : issue(field, 'Field "with" must be an array of id objects.');
  }
  if (field === "drawn") {
    const box = (item: unknown) => isPlainObject(item) && isIdObject(item["id"]) && ["x", "y", "width", "height"].every((key) => typeof item[key] === "number");
    return Array.isArray(value) && value.every(box) ? null : issue(field, 'Field "drawn" must be an array of { id, x, y, width, height }.');
  }
  if (field === "remove_links") {
    return value === true ? null : issue(field, 'Field "remove_links" must be true, or left out.');
  }
  if (field === "id" || field === "new_id" || field === "page_id" || field === "node_id" || field === "instance_id" || field === "component_id") {
    if (!isIdObject(value)) return issue(field, `Field "${field}" must be an id object { value: string }.`);
    return null;
  }
  if (field === "parent_id") {
    if (!(isIdObject(value) || value === null)) {
      return issue(field, `Field "${field}" must be an id object or null.`);
    }
    return null;
  }
  if (field === "token_id") {
    if (!(isIdObject(value) || value === null)) {
      return issue(field, `Field "${field}" must be an id object or null.`);
    }
    return null;
  }
  if (field === "name" || field === "theme" || field === "property" || field === "key") {
    if (typeof value !== "string" || (field === "name" && value.length === 0)) {
      return issue(field, `Field "${field}" must be a${field === "name" ? " non-empty" : ""} string.`);
    }
    return null;
  }
  if (field === "layout") {
    if (!isPlainObject(value)) return issue(field, 'Field "layout" must be an object.');
    // Track sizes are checked before anything is stored or dropped, so the reason names the track.
    const error = gridTracksError(value, `${basePath}.layout`) ?? validateLayoutInput(value as unknown as Parameters<typeof validateLayoutInput>[0]);
    return error ? issue(field, error) : null;
  }
  if (field === "patch" || field === "paint" || field === "variant") {
    if (!isPlainObject(value)) return issue(field, `Field "${field}" must be an object.`);
    return null;
  }
  if (field === "placement") {
    // null puts the layer back in flow. The shape is checked with the core's own rules: the
    // command normalises both anchors, so a missing one must be rejected here.
    if (value === null) return null;
    const modes = sizeModesForPlacement(isPlainObject(value) ? (value as unknown as Placement) : null, ["fixed", "fixed"]);
    const error = placementError({ placement: value, parent_id: { value: "parent" }, size_mode: modes }, basePath);
    return error ? issue(field, error) : null;
  }
  if (field === "grid_span") {
    // null removes the span.
    const error = gridSpanError({ grid_span: value }, basePath);
    return error ? issue(field, error) : null;
  }
  if (field === "grid_cell") {
    // null removes the cell, the row span and the alignment.
    const error = gridCellError({ grid_cell: value }, basePath);
    return error ? issue(field, error) : null;
  }
  if (field === "set" && kind === "SetLayoutItem") {
    const error = layoutItemSetError(value, `${basePath}.set`);
    return error ? issue(field, error) : null;
  }
  if (field === "breakpoint") {
    // The core's own shape rules. Overlap with existing ranges needs the document: the engine checks it.
    const error = isPlainObject(value) ? breakpointsError([value]) : "must be an object.";
    return error ? issue(field, `Field "breakpoint" is not a width range: ${error}`) : null;
  }
  if (field === "range_ids") {
    if (!Array.isArray(value) || value.length === 0 || !value.every(isIdObject)) {
      return issue(field, 'Field "range_ids" must be a non-empty array of id objects.');
    }
    return null;
  }
  if (field === "set") {
    const error = widthOverrideSetError(value, `${basePath}.set`);
    return error ? issue(field, error) : null;
  }
  if (field === "before") {
    return value === null || isIdObject(value) ? null : issue(field, 'Field "before" must be an id object or null.');
  }
  if (field === "ids") {
    return Array.isArray(value) && value.length > 0 && value.every(isIdObject)
      ? null
      : issue(field, 'Field "ids" must be a non-empty array of id objects.');
  }
  if (field === "modes") {
    return value === null || isPlainObject(value) ? null : issue(field, 'Field "modes" must be an object or null.');
  }
  if (field === "guide") {
    // Its axis, position and color are checked by the engine with the document rules.
    return isPlainObject(value) && isIdObject(value["id"]) ? null : issue(field, 'Field "guide" must be an object with an id.');
  }
  if (field === "node" || field === "token" || field === "component" || field === "collection" || (field === "style" && kind === "CreateStyle")) {
    if (!isPlainObject(value)) return issue(field, `Field "${field}" must be an object.`);
    if (!isIdObject(value["id"])) {
      return issue(`${field}.id`, `Field "${field}.id" must be an id object { value: string }.`);
    }
    if (field !== "token" && typeof value["name"] !== "string") {
      return issue(`${field}.name`, `Field "${field}.name" must be a string.`);
    }
    return null;
  }
  if (field === "value") {
    return null;
  }
  return null;
}

/**
 * Validate a versioned command batch against the version 1 command list.
 * All-or-nothing: any issue rejects the entire batch with index and reason.
 */
export function validateOperationBatch(
  input: unknown,
  options: OperationValidationOptions = {},
): OperationValidationResult {
  const limits: OperationValidationLimits = {
    ...DEFAULT_OPERATION_VALIDATION_LIMITS,
    ...(options.limits ?? {}),
  };
  const issues: OperationValidationIssue[] = [];
  const reject = (): OperationValidationResult => ({
    ok: false,
    error: {
      code: "OPERATION_BATCH_REJECTED",
      message: `Command batch rejected (${issues.length} issue(s)); no command was accepted.`,
      issues,
      rejected_all: true,
      accepted_count: 0,
    },
  });

  if (!isPlainObject(input)) {
    issues.push({
      index: null,
      code: "INVALID_BATCH",
      reason: "Expected a versioned command envelope object.",
    });
    return reject();
  }

  const schemaVersion = input["schema_version"];
  if (schemaVersion !== OPERATION_COMMAND_SCHEMA_VERSION) {
    issues.push({
      index: null,
      code: "UNSUPPORTED_SCHEMA_VERSION",
      reason: `Unsupported schema_version "${String(schemaVersion)}"; expected "${OPERATION_COMMAND_SCHEMA_VERSION}".`,
      path: "schema_version",
    });
    return reject();
  }

  const batchDocumentId = input["document_id"];
  if (typeof batchDocumentId !== "string" || batchDocumentId.length === 0) {
    issues.push({
      index: null,
      code: "MISSING_FIELD",
      reason: 'Batch must contain a non-empty "document_id".',
      path: "document_id",
    });
  } else if (
    options.expected_document_id !== undefined &&
    batchDocumentId !== options.expected_document_id
  ) {
    issues.push({
      index: null,
      code: "FOREIGN_DOCUMENT",
      reason: `Batch targets document "${batchDocumentId}", expected "${options.expected_document_id}".`,
      path: "document_id",
    });
  }

  const rawCommands = input["commands"];
  if (!Array.isArray(rawCommands)) {
    issues.push({
      index: null,
      code: "INVALID_FIELD_TYPE",
      reason: '"commands" must be an array.',
      path: "commands",
    });
    return reject();
  }
  if (rawCommands.length === 0) {
    issues.push({
      index: null,
      code: "EMPTY_COMMANDS",
      reason: "Command batch must contain at least one command.",
      path: "commands",
    });
  }
  if (rawCommands.length > limits.max_commands) {
    issues.push({
      index: null,
      code: "TOO_MANY_COMMANDS",
      reason: `Batch has ${rawCommands.length} commands; limit is ${limits.max_commands}.`,
      path: "commands",
    });
  }

  const operations: Operation[] = [];
  const commandIds: Array<string | null> = [];

  rawCommands.forEach((rawEntry, index) => {
    if (typeof rawEntry === "string") {
      issues.push({
        index,
        code: "INVALID_COMMAND_TYPE",
        reason: "Command entry must be an object; text is never executed as code.",
      });
      return;
    }
    if (!isPlainObject(rawEntry)) {
      issues.push({
        index,
        code: "INVALID_COMMAND_TYPE",
        reason: "Command entry must be an object with a command and optional document_id.",
      });
      return;
    }

    const wrapper = "command" in rawEntry && !("kind" in rawEntry);
    let commandId: string | undefined;
    if (wrapper) {
      const entryId = rawEntry["id"];
      commandId = typeof entryId === "string" ? entryId : undefined;
      if (entryId !== undefined && typeof entryId !== "string") {
        issues.push({
          index,
          code: "INVALID_FIELD_TYPE",
          reason: 'Command entry "id" must be a string when present.',
          path: "id",
        });
      }
    }

    const targetDocumentRaw = rawEntry["document_id"];
    let targetDocumentId: string | undefined;
    if (targetDocumentRaw !== undefined) {
      if (typeof targetDocumentRaw !== "string" || targetDocumentRaw.length === 0) {
        issues.push({
          index,
          code: "INVALID_FIELD_TYPE",
          reason: 'Command "document_id" must be a non-empty string when present.',
          path: "document_id",
          ...(commandId !== undefined ? { command_id: commandId } : {}),
        });
      } else {
        targetDocumentId = targetDocumentRaw;
      }
    }

    let commandRaw: unknown;
    if (wrapper) {
      commandRaw = rawEntry["command"];
    } else {
      // Flat operation form: strip envelope-only document_id from the operation.
      const { document_id: _doc, ...rest } = rawEntry;
      commandRaw = rest;
    }

    if (typeof commandRaw === "string") {
      issues.push({
        index,
        code: "INVALID_COMMAND_TYPE",
        reason: "Command text is not executed as code; expected a typed command object.",
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
      return;
    }
    if (!isPlainObject(commandRaw)) {
      issues.push({
        index,
        code: "INVALID_COMMAND_TYPE",
        reason: "Command must be an object with a typed kind.",
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
      return;
    }

    const effectiveDocumentId = targetDocumentId ?? (typeof batchDocumentId === "string" ? batchDocumentId : "");
    if (
      typeof batchDocumentId === "string" &&
      effectiveDocumentId !== batchDocumentId
    ) {
      issues.push({
        index,
        code: "FOREIGN_DOCUMENT",
        reason: `Command targets document "${effectiveDocumentId}", but the batch document is "${batchDocumentId}".`,
        path: "document_id",
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
    } else if (
      options.expected_document_id !== undefined &&
      effectiveDocumentId !== options.expected_document_id
    ) {
      issues.push({
        index,
        code: "FOREIGN_DOCUMENT",
        reason: `Command targets document "${effectiveDocumentId}", expected "${options.expected_document_id}".`,
        path: "document_id",
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
    }

    const kind = commandRaw["kind"];
    if (!isOperationKind(kind)) {
      issues.push({
        index,
        code: "UNKNOWN_COMMAND",
        reason: `Command kind "${String(kind)}" is not in schema ${OPERATION_COMMAND_SCHEMA_VERSION} command list.`,
        path: "kind",
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
      return;
    }

    const basePath = "command";
    for (const field of [...REQUIRED_FIELDS[kind], ...(OPTIONAL_FIELDS[kind] ?? []).filter((name) => name in commandRaw)]) {
      if (!(field in commandRaw) || commandRaw[field] === undefined) {
        issues.push({
          index,
          code: "MISSING_FIELD",
          reason: `Missing required field "${field}" for ${kind}.`,
          path: `${basePath}.${field}`,
          ...(commandId !== undefined ? { command_id: commandId } : {}),
        });
        continue;
      }
      // `set` is also the changed values of a width override; here it is a whole object with an id.
      const shape = kind === "CreateComponentSet" ? "collection" : field;
      const typeIssue = validateFieldType(shape, commandRaw[field], basePath, index, commandId, kind);
      if (typeIssue) issues.push(typeIssue);
    }
    if (kind === "SetPlacement" && commandRaw["position"] !== undefined) {
      const position = commandRaw["position"];
      if (!isPlainObject(position) || typeof position["x"] !== "number" || typeof position["y"] !== "number") {
        issues.push({
          index,
          code: "INVALID_FIELD_TYPE",
          reason: 'Field "position" must be an object { x: number, y: number }.',
          path: `${basePath}.position`,
          ...(commandId !== undefined ? { command_id: commandId } : {}),
        });
      }
    }

    // The variants of a set are read before the engine sees them (dependencies, agent areas).
    const holder = kind === "CreateComponentSet" ? commandRaw["set"] : kind === "UpdateComponentSet" ? commandRaw["patch"] : undefined;
    if (isPlainObject(holder) && (kind === "CreateComponentSet" || holder["members"] !== undefined)) {
      const members = holder["members"];
      if (!Array.isArray(members) || !members.every((member) => isPlainObject(member) && isIdObject(member["component_id"]))) {
        issues.push({
          index,
          code: "INVALID_FIELD_TYPE",
          reason: "The members of a set must be a list of variants, each with a component_id.",
          path: `${basePath}.${kind === "CreateComponentSet" ? "set" : "patch"}.members`,
          ...(commandId !== undefined ? { command_id: commandId } : {}),
        });
      }
    }

    if (kind === "UpdateComponent" && isPlainObject(commandRaw["patch"]) && commandRaw["patch"]["nodes"] !== undefined) {
      const layers = commandRaw["patch"]["nodes"];
      if (!Array.isArray(layers) || layers.length === 0 || !layers.every((layer) => isPlainObject(layer) && isIdObject(layer["id"]))) {
        issues.push({
          index,
          code: "INVALID_FIELD_TYPE",
          reason: 'Field "patch.nodes" must be a non-empty list of whole layers.',
          path: `${basePath}.patch.nodes`,
          ...(commandId !== undefined ? { command_id: commandId } : {}),
        });
      }
    }

    // Lists of layers that are read before the engine sees the command: another value is refused by its field.
    const layerLists: Array<[string, unknown, boolean]> = [];
    if (kind === "CreateComponent" && isPlainObject(commandRaw["component"])) layerLists.push(["component.nodes", commandRaw["component"]["nodes"], true]);
    if (kind === "UpdateComponent" && isPlainObject(commandRaw["patch"])) layerLists.push(["patch.node_patches", commandRaw["patch"]["node_patches"], false]);
    for (const [field, list, required] of layerLists) {
      if (!required && (list === undefined || list === null)) continue;
      const entry = (item: unknown) => isPlainObject(item) && isIdObject(item["id"]) && (required || isPlainObject(item["patch"]));
      if (!Array.isArray(list) || !list.every(entry)) {
        issues.push({
          index,
          code: "INVALID_FIELD_TYPE",
          reason: required ? `Field "${field}" must be a list of whole layers.` : `Field "${field}" must be a list of { id, patch }.`,
          path: `${basePath}.${field}`,
          ...(commandId !== undefined ? { command_id: commandId } : {}),
        });
      }
    }

    if (kind === "ClearWidthOverride" && commandRaw["properties"] !== undefined && commandRaw["properties"] !== null) {
      // Omitted or null clears every property; an empty list would be a silent no-op.
      const properties = commandRaw["properties"];
      const known = OVERRIDABLE_PROPERTIES as readonly unknown[];
      if (!Array.isArray(properties) || properties.length === 0 || !properties.every((entry) => known.includes(entry))) {
        issues.push({
          index,
          code: "INVALID_FIELD_TYPE",
          reason: `Field "properties" must list overridable properties: ${OVERRIDABLE_PROPERTIES.join(", ")}.`,
          path: `${basePath}.properties`,
          ...(commandId !== undefined ? { command_id: commandId } : {}),
        });
      }
    }

    if (kind === "AddGuide" || kind === "UpdateGuide" || kind === "RemoveGuide") {
      // The frame that holds a guide, and the one that gets it; null or nothing means the page.
      for (const field of ["node_id", "to"]) {
        const value = commandRaw[field];
        if (value !== undefined && value !== null && !isIdObject(value)) {
          issues.push({
            index,
            code: "INVALID_FIELD_TYPE",
            reason: `Field "${field}" must be an id object or null.`,
            path: `${basePath}.${field}`,
            ...(commandId !== undefined ? { command_id: commandId } : {}),
          });
        }
      }
    }

    forbiddenKeys(commandRaw, basePath, index, commandId, issues);
    walkLimits(commandRaw, basePath, 0, index, commandId, limits, issues, new WeakSet<object>());

    // Normalized operation for the core API (envelope field removed).
    const normalized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(commandRaw)) {
      if (key === "document_id") continue;
      normalized[key] = structuredClone(value);
    }
    // Alignment and line height of text in any operation that can carry a text body.
    const textIssue = issues.some((item) => item.index === index)
      ? null
      : textOperationIssue(null, normalized as unknown as Operation);
    if (textIssue) {
      issues.push({
        index,
        code: "INVALID_FIELD_TYPE",
        reason: textIssue,
        path: `${basePath}.text`,
        ...(commandId !== undefined ? { command_id: commandId } : {}),
      });
    }
    operations.push(normalized as unknown as Operation);
    commandIds.push(commandId ?? null);
  });

  if (issues.length > 0) {
    return reject();
  }

  return {
    ok: true,
    schema_version: OPERATION_COMMAND_SCHEMA_VERSION,
    document_id: batchDocumentId as string,
    operations,
    command_ids: commandIds,
    issues: [],
  };
}
