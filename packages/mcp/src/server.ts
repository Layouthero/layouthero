// MCP server — M3-07 / C3-05.
// JSON-RPC 2.0 over stdio and remote (HTTP/SSE). Discovers versioned
// read/propose/apply/reject/undo/render tools; tool scopes are enforced.
import { gifInfo, pictureRefs, guidesToWire, privateLetterLabels, boundValuesRows, canonicalJson, type DocumentStore, type Operation, describeSlot, inspectSelectionValues, instanceSlotReport, itemPlaces, lookSectionsForLayer, parseId, parsePropertyPath, propertyTargets, selectionValues, withheldLayerIds, type Component, type ComponentProperty, type ComponentSlot, type Document, type Node } from "@layouthero/core";
import type { Provider } from "@layouthero/provider";
import {
  ProposalEngine,
  validateOperationBatch,
  OPERATION_COMMAND_SCHEMA_VERSION,
} from "@layouthero/proposal";
import {
  createPermissionManager,
  ROLE_SCOPES,
  type PermissionManager,
  type Role,
} from "@layouthero/permissions";
import { addsId, withholding, WITHHELD_REFUSAL, type Withholding } from "./withhold";
import { unheld } from "./unheld";
import { guardArguments, guardError, guardResult, MAX_REQUEST_CHARS, SERVER_INSTRUCTIONS } from "./guard";
import type {
  McpServer,
  McpServerOptions,
  McpTool,
  McpSession,
  McpJsonRpcRequest,
  McpJsonRpcResult,
  McpStdioIo,
  McpTransport,
  BuildDefaultToolsOptions,
} from "./types";

function createId(): string {
  return `mcp-${crypto.randomUUID?.() ?? fallbackId()}`;
}

function fallbackId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/[+/=]/g, "").slice(0, 22);
}

function okResult(id: string | number, result: unknown): McpJsonRpcResult {
  return { jsonrpc: "2.0", id, result };
}

function errResult(id: string | number, code: number, message: string): McpJsonRpcResult {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;
const FORBIDDEN = -32001;

function roleFromActorKind(actorKind: string | undefined): Role {
  if (actorKind && actorKind in ROLE_SCOPES) return actorKind as Role;
  return "mcp_tool";
}

/** The warnings an agent may hear: a warning names the layer it is about, and a withheld one is not named. */
const mayBeSaid = (warnings: readonly string[] | undefined, withheld: Withholding): { warnings?: string[] } => {
  const told = warnings?.filter((line) => !withheld.mentions(line)) ?? [];
  return told.length > 0 ? { warnings: told } : {};
};

export class McpServerImpl implements McpServer {
  private tools = new Map<string, McpTool>();
  private sessions = new Map<string, McpSession>();
  private transport: McpTransport;
  private actorId: string;
  private actorKind: string;
  private permissions: PermissionManager;
  private listening = false;
  private server?: AbortController;

  constructor(options: McpServerOptions) {
    this.transport = options.transport;
    this.actorId = options.actorId ?? "mcp-client";
    this.actorKind = options.actorKind ?? "mcp_tool";
    this.permissions =
      options.permissions ??
      createPermissionManager({
        actor_id: this.actorId,
        actor_kind: roleFromActorKind(options.actorKind),
      });
  }

  start(): Promise<void> {
    this.listening = true;
    return Promise.resolve();
  }

  stop(): Promise<void> {
    this.listening = false;
    this.server?.abort();
    return Promise.resolve();
  }

  isListening(): boolean {
    return this.listening;
  }

  registerTool(tool: McpTool): void {
    this.tools.set(tool.name, tool);
  }

  listTools(): McpTool[] {
    return Array.from(this.tools.values());
  }

  async handleRequest(raw: string): Promise<string | null> {
    if (raw.length > MAX_REQUEST_CHARS) return JSON.stringify(errResult(0, INVALID_REQUEST, "REQUEST_TOO_LARGE"));
    let req: McpJsonRpcRequest;
    try {
      req = JSON.parse(raw);
    } catch {
      return JSON.stringify(errResult(0, PARSE_ERROR, "Parse error"));
    }
    if (!req || typeof req.method !== "string") {
      return JSON.stringify(errResult(req?.id ?? 0, INVALID_REQUEST, "Invalid Request"));
    }

    const sessionId = createId();
    const session: McpSession = {
      id: sessionId,
      transport: this.transport,
      actorId: this.actorId,
      actorKind: this.actorKind,
      connectedAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
    };
    this.sessions.set(sessionId, session);

    const result = await this.dispatch(req, session);
    this.sessions.delete(sessionId);
    return result ? JSON.stringify(result) : null;
  }

  private async dispatch(req: McpJsonRpcRequest, session: McpSession): Promise<McpJsonRpcResult | null> {
    const { method } = req;
    const params = req.params ?? {};

    if (method === "initialize") {
      return okResult(req.id, {
        protocolVersion: "2024-11-05",
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: "layouthero", version: "0.1.0" },
        instructions: SERVER_INSTRUCTIONS,
      });
    }
    if (method === "initialized" || method === "notifications/initialized") {
      return null;
    }
    if (method === "tools/list") {
      return okResult(req.id, {
        tools: this.listTools().map(({ handler: _handler, ...t }) => ({
          ...t,
          version: t.version ?? "1.0.0",
        })),
      });
    }
    if (method === "tools/call") {
      const name = (params as { name?: string }).name;
      const tool = this.tools.get(name!);
      if (!tool) {
        return errResult(req.id, METHOD_NOT_FOUND, `Unknown tool: ${name}`);
      }
      const decision = this.permissions.can(tool.requiredScope);
      if (!decision.ok) {
        return errResult(req.id, FORBIDDEN, `Permission denied for tool '${name}': ${decision.reason}`);
      }
      const guarded = guardArguments(tool, (params as { arguments?: unknown }).arguments);
      if (!guarded.ok) {
        this.permissions.audit(`guard:${tool.name}`, "denied", undefined, "ARGUMENTS_INVALID");
        return errResult(req.id, INVALID_PARAMS, `ARGUMENTS_INVALID: ${guarded.reason}`);
      }
      try {
        return okResult(req.id, guardResult(await tool.handler(guarded.args, session)));
      } catch (e) {
        return errResult(req.id, INTERNAL_ERROR, guardError(e));
      }
    }
    return errResult(req.id, METHOD_NOT_FOUND, `Unknown method: ${method}`);
  }
}

export function createMcpServer(options: McpServerOptions): McpServer {
  return new McpServerImpl(options);
}

/**
 * Line-framed stdio MCP loop: one JSON-RPC message per input line,
 * one JSON response line per request (notifications produce no output).
 */
export async function serveStdio(server: McpServer, io: McpStdioIo): Promise<void> {
  await server.start();
  try {
    for await (const rawLine of io.lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const response = await server.handleRequest(line);
      if (response !== null) io.writeLine(response);
    }
  } finally {
    await server.stop();
  }
}

export function buildDefaultTools(
  store: DocumentStore,
  provider: Provider | null,
  engine: ProposalEngine,
  options: BuildDefaultToolsOptions = {},
): McpTool[] {
  const approvalGate = options.approval;
  const approvalRequired = Boolean(approvalGate && approvalGate.require_approval !== false);
  const tools: McpTool[] = [
    {
      name: "read",
      version: "1.0.0",
      description: "Read document state at current revision",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      requiredScope: "preview",
      handler: async () => {
        const doc = store.getSnapshot();
        return {
          revision: store.getRevision(),
          document_id: doc.manifest.document_id.value,
          project_id: doc.manifest.project_id.value,
          title: doc.manifest.title,
        };
      },
    },
    {
      name: "propose",
      version: "1.0.0",
      description: "Create an isolated proposal diff without mutating the document",
      inputSchema: {
        type: "object",
        properties: {
          operations: { type: "array" },
          brief: { type: "string" },
        },
        required: ["operations"],
        additionalProperties: false,
      },
      requiredScope: "preview",
      handler: async (args) => {
        const docId = store.getSnapshot().manifest.document_id.value;
        const validation = validateOperationBatch(
          {
            schema_version: OPERATION_COMMAND_SCHEMA_VERSION,
            document_id: docId,
            commands: args.operations,
          },
          { expected_document_id: docId },
        );
        if (!validation.ok) {
          const detail = validation.error.issues
            .map((i) => `[${i.index ?? "batch"}] ${i.code}: ${i.reason}`)
            .join("; ");
          throw new Error(`${validation.error.code}: ${validation.error.message} ${detail}`);
        }
        const ops: Operation[] = validation.operations;
        const brief = (args.brief as string) ?? "MCP proposal";
        const ctx = {
          brief,
          selectedFrameIds: [],
          selectedTokenIds: [],
          assetIds: [],
          revision: String(store.getRevision()),
          previewSizeEstimate: ops.length,
        };
        const base = store.getDocument();
        const withheld = withholding(base, options);
        const lacking = options.files ? unheld(ops, base, options.files(), withheld) : null;
        if (lacking) throw new Error(lacking);
        // Naming a withheld layer is answered as naming one that does not exist: the core is asked about such a one.
        const asked = withheld.disguise(ops);
        // An agent does not move what it may not see, also not inside a frame it can see.
        if (!asked && withheld.wouldMove(ops)) throw new Error(WITHHELD_REFUSAL);
        const result = engine.createProposal(base, asked?.operations ?? ops, ctx);
        if (asked) {
          if (result.ok) {
            engine.rejectProposal(result.value.id);
            // An id that is taken cannot be answered as one that is missing: it is taken, like a deleted one.
            if (ops.some((op) => addsId(op, asked.named))) throw new Error(`Duplicate or deleted id ${asked.named}`);
            throw new Error(`Node ${asked.named} not found`);
          }
          throw new Error(asked.restore(withheld.refusal(result.error.message)));
        }
        if (!result.ok) throw new Error(withheld.refusal(result.error.message));
        const { warnings, ...diff } = result.value.diff;
        const told = mayBeSaid(warnings, withheld);
        // A copy of a page holds copies of withheld layers under new ids: those are not named either.
        const after = ops.some((op) => op.kind === "DuplicatePage") ? engine.previewOperations(base, ops) : null;
        const added = after?.ok ? withholding(after.value.document, options).visible(diff.added_ids) : diff.added_ids;
        return {
          proposal_id: result.value.id,
          base_revision: result.value.base_revision,
          status: result.value.status,
          diff: {
            ...diff,
            added_ids: withheld.visible(added),
            removed_ids: withheld.visible(diff.removed_ids),
            modified_ids: withheld.visible(diff.modified_ids),
            ...(diff.affected_instance_ids ? { affected_instance_ids: withheld.visible(diff.affected_instance_ids) } : {}),
            affected_frame_ids: withheld.visible(diff.affected_frame_ids),
            // A component whose own root is withheld is not named here either.
            ...(diff.dependency_counts
              ? {
                  dependency_counts: Object.fromEntries(
                    Object.entries(diff.dependency_counts).filter(([id]) => base.components.every((c) => c.id.value !== id || !withheld.has(c.root_node_id.value))),
                  ),
                }
              : {}),
            ...told,
          },
          ...told,
          ...withheld.notice,
          operations_digest: canonicalJson(result.value.operations),
          requires_approval: approvalRequired,
          ...(approvalGate?.ttl_ms !== undefined ? { approval_ttl_ms: approvalGate.ttl_ms } : {}),
          ...(approvalGate?.issued_by ? { approval_issued_by: approvalGate.issued_by } : {}),
        };
      },
    },
    {
      name: "apply",
      version: "1.0.0",
      description: "Apply an approved proposal once through the DocumentStore",
      inputSchema: {
        type: "object",
        properties: {
          proposal_id: { type: "string" },
          actor_id: { type: "string" },
          approval_id: { type: "string" },
        },
        required: ["proposal_id", "actor_id"],
        additionalProperties: false,
      },
      requiredScope: "write",
      handler: async (args, session) => {
        const proposalId = args.proposal_id as string;
        // Audit identity comes from the authenticated session, never from client input.
        const actorId = session.actorId;
        const proposal = engine.getProposal(proposalId);
        if (!proposal) throw new Error(`Proposal ${proposalId} not found`);
        if (proposal.status === "applied") {
          throw new Error(`PROPOSAL_ALREADY_APPLIED: Proposal "${proposalId}" already applied.`);
        }
        if (proposal.status !== "draft" && proposal.status !== "review") {
          throw new Error(`PROPOSAL_NOT_DRAFT: Proposal "${proposalId}" is ${proposal.status}.`);
        }
        const currentRevision = store.getRevision();
        if (proposal.base_revision !== currentRevision) {
          throw new Error(
            `STALE_CONFLICT: Proposal "${proposalId}" was built on revision ${proposal.base_revision}, but document is at ${currentRevision}.`,
          );
        }
        if (approvalRequired && approvalGate) {
          const approvalId = args.approval_id;
          if (typeof approvalId !== "string" || approvalId.length === 0) {
            throw new Error(
              "APPROVAL_REQUIRED: explicit approval is required to apply this proposal",
            );
          }
          const digest = canonicalJson(proposal.operations);
          const now = approvalGate.now ? approvalGate.now() : new Date().toISOString();
          const consumed = approvalGate.permissions.consumeApproval(
            approvalId,
            session.actorId,
            proposal.base_revision,
            digest,
            now,
            { project_id: store.getSnapshot().manifest.project_id.value, tool: "apply" },
          );
          if (!consumed) {
            const audit = approvalGate.permissions.getAuditLog();
            const last = audit[audit.length - 1];
            const reason =
              last && last.action === `consume_approval:${approvalId}` && last.reason
                ? last.reason
                : "approval rejected";
            throw new Error(`APPROVAL_DENIED: ${reason}`);
          }
        }
        const withheld = withholding(store.getDocument(), options);
        const result = engine.applyProposal(store, proposalId, actorId, undefined, options.beforeCommit);
        if (!result.ok) throw new Error(withheld.refusal(`${result.error.code}: ${result.error.message}`));
        if (options.onApplied) {
          await options.onApplied({ store, proposal_id: proposalId, actor_id: actorId });
        }
        // A detach brings out layers that did not exist before: those are looked up in the document as it is now.
        const after = withholding(store.getDocument(), options);
        return {
          proposal_id: proposalId,
          status: "applied",
          revision: result.value.revision,
          changed_ids: after.visible(withheld.visible(result.value.changed_ids)),
          // Said again here: an agent that only reads this answer must not think that the value shows.
          ...mayBeSaid(proposal.diff.warnings, withheld),
          ...withheld.notice,
        };
      },
    },
    {
      name: "reject",
      version: "1.0.0",
      description: "Reject a draft/review proposal without mutating the document",
      inputSchema: {
        type: "object",
        properties: {
          proposal_id: { type: "string" },
        },
        required: ["proposal_id"],
        additionalProperties: false,
      },
      requiredScope: "write",
      handler: async (args) => {
        const proposalId = args.proposal_id as string;
        const result = engine.rejectProposal(proposalId);
        if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
        return { proposal_id: proposalId, status: result.value.status };
      },
    },
    {
      name: "undo",
      version: "1.0.0",
      description: "Undo an applied proposal as a new monotonic revision",
      inputSchema: {
        type: "object",
        properties: {
          proposal_id: { type: "string" },
        },
        required: ["proposal_id"],
        additionalProperties: false,
      },
      requiredScope: "undo_redo",
      handler: async (args) => {
        const proposalId = args.proposal_id as string;
        const result = engine.undoProposal(store, proposalId);
        if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
        return {
          proposal_id: proposalId,
          status: "superseded",
          revision: result.value.revision,
        };
      },
    },
  ];
  if (provider) tools.push(renderTool(provider, store));
  return tools;
}

function renderTool(provider: Provider, store: DocumentStore): McpTool {
  return {
    name: "render",
    version: "1.0.0",
    description: "Render document through provider render capability",
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string" },
      },
      required: ["format"],
      additionalProperties: false,
    },
    requiredScope: "preview",
    handler: async (args) => {
      const format = (args.format as string) ?? "json";
      const doc = store.getSnapshot();
      const out = await provider.render({
        document_id: doc.manifest.document_id.value,
        format: format as "png" | "svg" | "json",
      });
      return { format, data: out.data, byte_length: out.byte_length };
    },
  };
}

/** How much of one list `inspect` names, how long one of its texts may be, and how much all of them may take. */
const LISTED_VALUES = 20;
const LISTED_TEXT = 200;
const LISTED_PROPERTY_CHARS = 100_000;
const LISTED_SET_CHARS = 50_000;

/**
 * What an instance of each component can set, by the key `SetOverride` takes. A cut list says how long it is, a cut
 * text is marked, and a component past the size of the answer is named with the number of its properties only.
 *
 * Of the `withheld` layers nothing is said: a component whose root is one is left out, so is a property that drives
 * only such layers, and one that drives some of them is listed without its words. A yes/no property is part of what
 * the component offers, also when its layer is off: it is left out only for a `confidential` layer, one that is private
 * or confidential itself or stands in such a layer.
 */
function listedComponents(
  all: ReturnType<DocumentStore["getSnapshot"]>["components"],
  cap: number,
  withheld: ReadonlySet<string>,
  confidential: ReadonlySet<string>,
): { components: unknown[]; cut: boolean } {
  const components = all.filter((component) => !withheld.has(component.root_node_id.value));
  const secret = new Set(all.filter((component) => withheld.has(component.root_node_id.value)).map((component) => component.id.value));
  let cut = components.length > cap;
  let room = LISTED_PROPERTY_CHARS;
  const short = (value: unknown): unknown => {
    if (typeof value !== "string" || value.length <= LISTED_TEXT) return value;
    cut = true;
    return `${value.slice(0, LISTED_TEXT)}…`;
  };
  const list = (field: "choices" | "preferred", count: "choice_count" | "preferred_count", values: readonly string[] | undefined) => {
    if (!values) return {};
    if (values.length <= LISTED_VALUES) return { [field]: values.map(short) };
    cut = true;
    return { [field]: values.slice(0, LISTED_VALUES).map(short), [count]: values.length };
  };
  const listed = components.slice(0, cap).map((component) => {
    const all = (component.properties ?? []).flatMap((property) => {
      const layers = propertyTargets(property as ComponentProperty).map((target) => {
        const parsed = parsePropertyPath(component as Component, target);
        return parsed.ok ? parsed.targetNodeId.value : component.root_node_id.value;
      });
      if (property.type === "boolean") return layers.some((id) => confidential.has(id)) ? [] : [{ property, silent: false }];
      const held = layers.filter((id) => withheld.has(id)).length;
      return held > 0 && held === layers.length ? [] : [{ property, silent: held > 0 }];
    });
    // The limits say what `CreateNode`, `CreateInstance` and `MoveNode` into an instance may add.
    // A slot whose frame is withheld is not named at all, and neither is a component that is secret.
    const slots = (component.slots ?? []).filter((slot) => !withheld.has((slot as ComponentSlot).node_id.value));
    const named = {
      id: component.id.value,
      name: component.name,
      ...(slots.length
        ? {
            slots: slots.slice(0, LISTED_VALUES).map((slot) => {
              const entry = describeSlot(slot as ComponentSlot);
              return {
                ...entry,
                ...(entry.description === undefined ? {} : { description: short(entry.description) }),
                ...(entry.allowed_components ? { allowed_components: entry.allowed_components.filter((id) => !secret.has(id)) } : {}),
                ...(entry.preferred ? { preferred: entry.preferred.filter((id) => !secret.has(id)) } : {}),
              };
            }),
          }
        : {}),
    };
    const properties = [];
    for (const { property, silent } of all) {
      if (room <= 0) break;
      const value = silent || (property.type === "instance" && secret.has(property.default as string)) ? {} : { default: short(property.default) };
      const entry = {
        key: property.id ?? property.name,
        name: short(property.name),
        kind: property.type,
        ...value,
        ...list("choices", "choice_count", silent ? undefined : property.options),
        ...list("preferred", "preferred_count", property.preferred?.filter((id) => !secret.has(id))),
      };
      room -= JSON.stringify(entry).length;
      properties.push(entry);
    }
    // What an instance may change on each layer: the sections that are allowed and not locked.
    // A withheld layer is not named at all.
    const layers = (component as Component).nodes
      .filter((layer) => !withheld.has(layer.id.value))
      .slice(0, LISTED_VALUES)
      .map((layer) => ({
        id: layer.id.value,
        name: short(layer.name),
        kind: layer.kind,
        may_change: lookSectionsForLayer(component as Component, layer.id.value)
          .filter((section) => section.editable)
          .map((section) => section.id),
      }));
    const withLayers = layers.length > 0 ? { ...named, layers } : named;
    if (properties.length === all.length) return { ...withLayers, properties };
    cut = true;
    return { ...withLayers, property_count: all.length, ...(properties.length > 0 ? { properties } : {}) };
  });
  return { components: listed, cut };
}

/**
 * The sets of variants: the axes an instance takes in `SetInstanceVariant`, and which component is which variant.
 * Cut like the properties; a set past the size of the answer is named with the number of its variants only. A variant
 * whose component is withheld is left out, with the values only it has, and so is a set of nothing else.
 */
function listedSets(
  all: NonNullable<ReturnType<DocumentStore["getSnapshot"]>["component_sets"]>,
  components: ReturnType<DocumentStore["getSnapshot"]>["components"],
  cap: number,
  withheld: ReadonlySet<string>,
): { sets: unknown[]; cut: boolean } {
  const secret = new Set(components.filter((component) => withheld.has(component.root_node_id.value)).map((component) => component.id.value));
  const sets = all.flatMap((set) => {
    const members = set.members.filter((member) => !secret.has(member.component_id.value));
    if (members.length === set.members.length) return [set];
    if (members.length === 0) return [];
    const axes = set.axes.map(({ switch_on, states, ...axis }, at) => {
      // A member holds its values in the order of the axes.
      const values = axis.values.filter((value) => members.some((member) => member.values[at] === value));
      // When the default member is withheld, the next member becomes the default; a look on
      // its value would be the rest value, which a state may not be.
      const restValue = members[0]?.values[at];
      const kept = states
        ? Object.fromEntries(Object.entries(states).filter(([, value]) => values.includes(value) && value !== restValue))
        : undefined;
      return {
        ...axis,
        values,
        ...(switch_on !== undefined && values.includes(switch_on) ? { switch_on } : {}),
        ...(kept !== undefined && Object.keys(kept).length > 0 ? { states: kept } : {}),
      };
    });
    return [{ ...set, members, axes }];
  });
  let cut = sets.length > cap;
  let room = LISTED_SET_CHARS;
  const listed = sets.slice(0, cap).map((set) => {
    const named = { id: set.id.value, name: set.name };
    const entry = {
      ...named,
      axes: set.axes.map((axis) => ({
        name: axis.name,
        values: axis.values.slice(0, LISTED_VALUES),
        ...(axis.values.length > LISTED_VALUES ? { value_count: axis.values.length } : {}),
        ...(axis.switch_on === undefined ? {} : { switch_on: axis.switch_on }),
        ...(axis.states === undefined ? {} : { states: axis.states }),
      })),
      variants: set.members.slice(0, LISTED_VALUES).map((member) => ({ component_id: member.component_id.value, values: member.values })),
      ...(set.members.length > LISTED_VALUES ? { variant_count: set.members.length } : {}),
    };
    if (set.members.length > LISTED_VALUES || set.axes.some((axis) => axis.values.length > LISTED_VALUES)) cut = true;
    const size = JSON.stringify(entry).length;
    if (size <= room) {
      room -= size;
      return entry;
    }
    cut = true;
    return { ...named, variant_count: set.members.length };
  });
  return { sets: listed, cut };
}

/** What moves on a layer, its own picture or one of its fills: frames and time when the bytes are at hand. */
function movement(doc: { readonly animated_pictures?: readonly string[] | undefined }, node: unknown, assets: Record<string, Uint8Array> | undefined): { animated?: true | { frames: number; duration_ms: number; loop_count: number | null } } {
  if (!doc.animated_pictures) return {};
  const refs = pictureRefs(node);
  const moving = doc.animated_pictures.find((hash) => refs.has(hash));
  if (!moving) return {};
  const info = assets?.[moving] ? gifInfo(assets[moving]) : null;
  return { animated: info ? { frames: info.frames, duration_ms: info.duration_ms, loop_count: info.loop_count } : true };
}

/** The layers nearest the page first, so that a list that is cut still holds every screen. */
function nearestFirst<T extends { id: { value: string }; parent_id?: { value: string } | null }>(nodes: T[]): T[] {
  const parents = new Map(nodes.map((node) => [node.id.value, node.parent_id?.value]));
  const depth = (node: T): number => {
    let steps = 0;
    for (let parent = node.parent_id?.value; parent !== undefined && steps < nodes.length; parent = parents.get(parent)) steps += 1;
    return steps;
  };
  const depths = new Map(nodes.map((node) => [node, depth(node)]));
  return [...nodes].sort((a, b) => depths.get(a)! - depths.get(b)!);
}

/**
 * The values seen in a selection, as `selectionValues` reports them. Private, confidential and
 * hidden layers are withheld as in the other readings: a page is read without them, and a
 * withheld id is answered as if there were no such layer. Not part of `buildDefaultTools`.
 */
export function buildValuesTool(store: DocumentStore, options: { includeHidden?: boolean } = {}): McpTool {
  return {
    name: "values",
    version: "1.0.0",
    description: "List the colors, fonts, text sizes, corners, gaps and padding seen in a selection of layers of one page, with how many places use each value and what variable or style gives it (read-only)",
    inputSchema: {
      type: "object",
      properties: {
        page_id: { type: "string" },
        ids: { type: "array", items: { type: "string" } },
      },
      required: ["page_id", "ids"],
      additionalProperties: false,
    },
    requiredScope: "preview",
    handler: async (args) => {
      const document = store.getDocument();
      const withheld = withholding(document, options);
      const seen = document.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.filter((node) => !withheld.has(node.id.value)) }));
      const page = seen.find((candidate) => candidate.id.value === (args.page_id as string));
      if (!page) throw new Error(`page not found: ${args.page_id}`);
      const { rows } = selectionValues({ ...document, manifest: { ...document.manifest, pages: seen } }, parseId(args.page_id as string), (args.ids as string[]).map((id) => parseId(id)));
      const bounded = boundValuesRows(rows);
      return { revision: store.getRevision(), page_id: args.page_id, rows: bounded.rows, ...(bounded.omittedRows > 0 ? { omitted_rows: bounded.omittedRows } : {}), ...withheld.notice };
    },
  };
}

/**
 * Read-only bounded document summary. Not part of `buildDefaultTools` (that list is the
 * stable AI19 surface); hosts such as `mcp serve` register it explicitly.
 */
export function buildInspectTool(store: DocumentStore, options: { includeHidden?: boolean; assets?: Record<string, Uint8Array> } = {}): McpTool {
  return {
    name: "inspect",
    version: "1.0.0",
    description: "Summarise pages, frames, tokens, components with their properties and slots, what instances hold in slots, and sets of variants (bounded, read-only). Use values_of to also list the values seen in the chosen layers of one page.",
    inputSchema: {
      type: "object",
      properties: { values_of: { type: "array", items: { type: "string" } } },
      required: [],
      additionalProperties: false,
    },
    requiredScope: "preview",
    handler: async (args) => {
      const doc = store.getSnapshot();
      const cap = 200;
      const withheld = withholding(store.getDocument(), options);
      const chosen = Array.isArray(args.values_of) ? args.values_of.filter((id): id is string => typeof id === "string") : [];
      const shown = doc.manifest.pages.map((page) => ({
        page,
        nodes: page.nodes.filter((node) => !withheld.has(node.id.value)),
      }));
      const whole = doc as Document;
      const byId = new Map<string, Node>(shown.flatMap(({ nodes }) => nodes.map((node) => [node.id.value, node as unknown as Node] as const)));
      const slotsOf = (node: (typeof doc.manifest.pages)[number]["nodes"][number]) => {
        if (node.kind !== "instance") return {};
        const component = whole.components.find((item) => item.id.value === (node as Node).component_ref?.value);
        const slots = instanceSlotReport(whole, node as Node, byId);
        if (!slots) return {};
        const frameOf = new Map((component?.slots ?? []).map((slot) => [`${slot.id ?? ""}\u0000${slot.name}`, slot.node_id.value]));
        const kept = slots.filter((slot) => !withheld.has(frameOf.get(`${slot.id ?? ""}\u0000${slot.slot}`) ?? ""));
        return kept.length > 0 ? { slots: kept.map((slot) => ({ ...slot, content: slot.content.slice(0, cap) })) } : {};
      };
      // Private-use letters are said in words ("U+E123"), never as invisible characters.
      const symbolsOf = (node: (typeof doc.manifest.pages)[number]["nodes"][number]): string[] =>
        node.text && "characters" in node.text ? privateLetterLabels(node.text.characters) : [];
      const pages = shown.slice(0, cap).map(({ page, nodes }) => ({
        id: page.id.value,
        name: page.name,
        ...(page.modes ? { modes: page.modes } : {}),
        node_count: nodes.length,
        root_ids: withheld.visible(page.ordered_root_ids).slice(0, cap).map((id) => id.value),
        ...(page.guides ? { guides: guidesToWire(page.guides) } : {}),
        nodes: (nodes.length > cap ? nearestFirst(nodes) : nodes).slice(0, cap).map((node) => ({
          id: node.id.value,
          kind: node.kind,
          name: node.name,
          parent_id: node.parent_id ? node.parent_id.value : null,
          ...(node.modes ? { modes: node.modes } : {}),
          ...(symbolsOf(node).length > 0 ? { symbols: symbolsOf(node) } : {}),
          ...(node.style ? { style: node.style } : {}),
          ...(node.effect_style ? { effect_style: node.effect_style } : {}),
          ...(node.variant_tokens ? { variant_tokens: node.variant_tokens } : {}),
          // The sides, width and height, that an instance sizes itself.
          ...(node.own_size ? { own_size: node.own_size } : {}),
          // A picture that moves: frames and time when its bytes are at hand, else that it moves.
          ...movement(doc, node, options.assets),
          // The items of the appearance by name, so that a token can be bound to one with BindItemToken.
          ...(itemPlaces(node.surface).length > 0 ? { items: itemPlaces(node.surface).slice(0, cap) } : {}),
          ...slotsOf(node),
          ...(node.guides ? { guides: guidesToWire(node.guides) } : {}),
          ...(node.layout_grids?.length ? { layout_grids: node.layout_grids.map(({ id, ...grid }) => ({ id: id.value, ...grid })) } : {}),
        })),
      }));
      const withheldIds = new Set(withheldLayerIds(doc as Document));
      // With hidden layers included, what stays withheld is what is private or confidential.
      const listed = listedComponents(doc.components, cap, withheldIds, new Set(withheldLayerIds(doc as Document, { includeHidden: true })));
      const sets = listedSets(doc.component_sets ?? [], doc.components, cap, withheldIds);
      return {
        revision: store.getRevision(),
        title: doc.manifest.title,
        page_count: doc.manifest.pages.length,
        token_count: doc.tokens.length,
        component_count: doc.components.filter((component) => !withheld.has(component.root_node_id.value)).length,
        // Present only where the project has modes or saved styles.
        ...(doc.token_collections?.some((collection) => collection.modes)
          ? {
              token_collections: doc.token_collections.slice(0, cap).map((collection) => ({
                id: collection.id.value,
                name: collection.name,
                ...(collection.modes ? { modes: collection.modes, default_mode: collection.default_mode ?? collection.modes[0]!.id } : {}),
              })),
            }
          : {}),
        ...(doc.styles?.length ? { styles: doc.styles.slice(0, cap).map((style) => ({ id: style.id.value, name: style.name, kind: style.kind })) } : {}),
        components: listed.components,
        ...(sets.sets.length > 0 ? { component_sets: sets.sets } : {}),
        pages,
        truncated: listed.cut || sets.cut || shown.length > cap || shown.some(({ nodes }) => nodes.length > cap),
        ...(chosen.length > 0 ? { selection_values: inspectSelectionValues(whole, chosen, (id) => withheld.has(id)) } : {}),
        ...withheld.notice,
      };
    },
  };
}
