// Approvals for agents connected to `mcp serve`. The server process and the person's terminal share a
// private folder in the person's home: the server writes requests, only `mcp approvals` writes
// decisions, and the server checks a decision against the live proposal through the permission
// manager's one-use approvals. There is no MCP tool, argument or environment variable that approves.
//
// Limit: this separates the MCP client from the approval, not one program of this user account from
// another. A process that can already write to the person's home folder can write the document too.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { DocumentStore, canonicalJson, createOwnerActor, withRequiredFeatures, type Document, type Operation } from "@layouthero/core";
import type { McpTool } from "@layouthero/mcp";
import type { OneUseApproval, PermissionManager } from "@layouthero/permissions";
import { ProposalEngine } from "@layouthero/proposal";
import { describeChanges, safeText } from "./changePreview";
import { designPath, readDesign } from "./designFile";

export const APPROVAL_TTL_MS = 15 * 60_000;
/** Left-overs of a server that was killed. */
const REQUEST_MAX_AGE_MS = 24 * 60 * 60_000;
const MAX_PENDING = 50;
const REMOTE_ID = /^[0-9a-f]{8}$/;
const PROPOSAL_ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface ApprovalRequest {
  proposal_id: string;
  actor_id: string;
  project_id: string;
  document_id: string;
  base_revision: number;
  /** Digest of the document the proposal was made from. */
  base_digest: string;
  brief: string;
  operations: Operation[];
  created_at: string;
}

/** An access given with `mcp serve --http`. It lasts as long as its file is in the folder; the token is not in it. */
export interface RemoteAccess {
  id: string;
  url: string;
  started_at: string;
  expires_at: string;
}

export interface ApprovalDecision {
  state: "approved" | "rejected" | "revoked";
  decided_at: string;
  /** What was approved; kept when the approval is revoked. */
  approval?: {
    id: string;
    tool: "apply";
    project_id: string;
    expected_revision: number;
    operations_digest: string;
    expires_at: string;
  };
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
/** The server holds a document after a change, the person reads the saved one: only a save writes `required_features`. */
export const documentDigest = (document: Document): string => sha256(canonicalJson(withRequiredFeatures(document)));

/** From the account database, not from HOME or another variable the program that starts the server sets. */
const defaultRoot = (): string => join(userInfo().homedir, ".layouthero", "mcp-approvals");

export class ApprovalChannel {
  private readonly dir: string;

  constructor(documentFile: string, private readonly root: string = defaultRoot()) {
    this.dir = join(root, sha256(designPath(documentFile)).slice(0, 32));
  }

  /** Decisions count only in a real folder of this user that nobody else can write or read. */
  private assertPrivate(): void {
    for (const dir of [this.root, this.dir]) {
      const info = lstatSync(dir);
      const uid = process.getuid?.();
      if (!info.isDirectory() || (uid !== undefined && (info.uid !== uid || (info.mode & 0o077) !== 0))) {
        throw new Error(`APPROVALS_UNSAFE: ${dir} must be a folder only you can access (mode 700)`);
      }
    }
  }

  private read<T>(name: string): T | null {
    const file = join(this.dir, name);
    if (!existsSync(file)) return null;
    this.assertPrivate();
    return JSON.parse(readFileSync(file, "utf-8")) as T;
  }

  private write(name: string, value: unknown): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.assertPrivate();
    const tmp = join(this.dir, `.${randomUUID()}.tmp`);
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
    renameSync(tmp, join(this.dir, name));
  }

  request(id: string): ApprovalRequest | null {
    return PROPOSAL_ID.test(id) ? this.read(`${id}.request.json`) : null;
  }

  requests(): ApprovalRequest[] {
    if (!existsSync(this.dir)) return [];
    this.assertPrivate();
    return readdirSync(this.dir)
      .filter((name) => name.endsWith(".request.json"))
      .flatMap((name) => this.request(name.slice(0, -".request.json".length)) ?? [])
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  decision(id: string): ApprovalDecision | null {
    return PROPOSAL_ID.test(id) ? this.read(`${id}.decision.json`) : null;
  }

  isUsed(id: string): boolean {
    return PROPOSAL_ID.test(id) && existsSync(join(this.dir, `${id}.used`));
  }

  addRequest(request: ApprovalRequest): void {
    this.write(`${request.proposal_id}.request.json`, request);
  }

  decide(id: string, decision: ApprovalDecision): void {
    this.write(`${id}.decision.json`, decision);
  }

  markUsed(id: string): void {
    this.write(`${id}.used`, true);
  }

  remove(id: string): void {
    if (!PROPOSAL_ID.test(id)) return;
    for (const suffix of ["request.json", "decision.json", "used"]) rmSync(join(this.dir, `${id}.${suffix}`), { force: true });
  }

  addRemote(access: RemoteAccess): void {
    this.write(`${access.id}.remote.json`, access);
  }

  remote(id: string): RemoteAccess | null {
    return REMOTE_ID.test(id) ? this.read(`${id}.remote.json`) : null;
  }

  remotes(): RemoteAccess[] {
    if (!existsSync(this.dir)) return [];
    this.assertPrivate();
    return readdirSync(this.dir)
      .filter((name) => name.endsWith(".remote.json"))
      .flatMap((name) => this.remote(name.slice(0, -".remote.json".length)) ?? []);
  }

  removeRemote(id: string): void {
    if (REMOTE_ID.test(id)) rmSync(join(this.dir, `${id}.remote.json`), { force: true });
  }

  /** Drop the folder once it is empty. */
  tidy(): void {
    if (existsSync(this.dir) && readdirSync(this.dir).length === 0) rmdirSync(this.dir);
  }

  prune(now = Date.now()): void {
    for (const { proposal_id, created_at } of this.requests()) {
      if (!(now - Date.parse(created_at) < REQUEST_MAX_AGE_MS)) this.remove(proposal_id);
    }
    for (const { id, expires_at } of this.remotes()) {
      if (!(now < Date.parse(expires_at))) this.removeRemote(id);
    }
  }
}

/* ------------------------------- server side ------------------------------- */

export interface ServeApprovalOptions {
  channel: ApprovalChannel;
  store: DocumentStore;
  engine: ProposalEngine;
  /** The manager the `apply` tool consumes its approvals from. */
  approvals: PermissionManager;
  actorId: string;
}

/**
 * Connect the server's propose/apply/reject tools to the channel. The tools keep all their own checks:
 * an approval read from the channel becomes a one-use approval of the permission manager, which
 * compares it with the proposal the server holds. `close` removes this session's requests.
 */
export function connectApprovals(tools: McpTool[], options: ServeApprovalOptions): { tools: McpTool[]; close: () => void } {
  const { channel, store, engine, approvals, actorId } = options;
  const mine = new Set<string>();
  const issued = new Map<string, OneUseApproval>();
  const pendingCount = () => [...mine].filter((id) => channel.decision(id) === null).length;

  const approvalFor = (decision: ApprovalDecision): OneUseApproval | undefined => {
    const granted = decision.approval;
    if (!granted) return undefined;
    let approval = issued.get(granted.id);
    if (!approval) {
      const left = Date.parse(granted.expires_at) - Date.now();
      approval = approvals.createApproval(granted.expected_revision, granted.operations_digest, {
        project_id: granted.project_id,
        tool: granted.tool,
        issued_by: "person",
        ttl_ms: left > 0 ? Math.min(left, APPROVAL_TTL_MS) : 0,
      });
      issued.set(granted.id, approval);
    }
    if (decision.state === "revoked") approvals.revokeApproval(approval.id);
    return approval;
  };

  /** A tool that makes a proposal: the person gets a request for it. */
  const requested = (inner: McpTool["handler"]): McpTool["handler"] => async (args, session) => {
    if (pendingCount() >= MAX_PENDING) {
      throw new Error(`TOO_MANY_PENDING: ${MAX_PENDING} proposals already wait for a person; reject the ones you no longer need`);
    }
    const base = store.getDocument();
    const result = (await inner(args, session)) as { proposal_id?: string };
    // A change across the file may find nothing to change, or too much for one proposal.
    if (result.proposal_id === undefined) return result;
    const proposal = engine.getProposal(result.proposal_id)!;
    channel.addRequest({
      proposal_id: proposal.id,
      actor_id: actorId,
      project_id: base.manifest.project_id.value,
      document_id: base.manifest.document_id.value,
      base_revision: proposal.base_revision,
      base_digest: documentDigest(base),
      brief: typeof args.brief === "string" ? args.brief : "",
      operations: proposal.operations,
      created_at: new Date().toISOString(),
    });
    mine.add(proposal.id);
    return result;
  };

  const wrap: Record<string, (inner: McpTool["handler"]) => McpTool["handler"]> = {
    propose: requested,
    change_color: requested,
    rename_layers: requested,
    set_site_file: requested,
    delete_site_file: requested,
    apply: (inner) => async (args, session) => {
      const id = String(args.proposal_id);
      // Only a proposal of this session: its id was made here and never leaves with another meaning.
      const decision = mine.has(id) ? channel.decision(id) : null;
      if (decision?.state === "rejected") throw new Error("APPROVAL_DENIED: a person rejected this proposal");
      const approval = decision ? approvalFor(decision) : undefined;
      if (!approval) {
        if (mine.has(id) && args.approval_id === undefined && engine.getProposal(id)?.base_revision === store.getRevision()) {
          throw new Error("APPROVAL_REQUIRED: a person has to review this proposal in their own terminal: layouthero mcp approvals list --file <document>");
        }
        return inner(args, session);
      }
      try {
        return await inner({ ...args, approval_id: approval.id }, session);
      } finally {
        if (approval.consumed) channel.markUsed(id);
      }
    },
    reject: (inner) => async (args, session) => {
      const result = await inner(args, session);
      const id = String(args.proposal_id);
      if (mine.delete(id)) channel.remove(id);
      return result;
    },
  };
  channel.prune();
  return {
    tools: tools.map((tool) => (wrap[tool.name] ? { ...tool, handler: wrap[tool.name]!(tool.handler) } : tool)),
    close: () => {
      for (const id of mine) channel.remove(id);
      mine.clear();
      channel.tidy();
    },
  };
}

/* ------------------------------- person side ------------------------------- */

export interface ApprovalTerminal {
  /** True only when a person can see the preview and type the answer. */
  interactive: boolean;
  print: (line: string) => void;
  ask: (question: string) => Promise<string>;
}

export const processTerminal = (): ApprovalTerminal => ({
  interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
  print: (line) => console.log(line),
  ask: async (question) => {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await prompt.question(question);
    } finally {
      prompt.close();
    }
  },
});

type RequestStatus = "pending" | "approved" | "expired" | "rejected" | "revoked" | "used";

function statusOf(channel: ApprovalChannel, id: string): RequestStatus {
  if (channel.isUsed(id)) return "used";
  const decision = channel.decision(id);
  if (!decision) return "pending";
  if (decision.state !== "approved") return decision.state;
  return Date.parse(decision.approval?.expires_at ?? "") > Date.now() ? "approved" : "expired";
}

async function readBase(file: string): Promise<Document> {
  const { document } = await readDesign(file);
  // The same reading as the server's, so equal documents have equal digests.
  return new DocumentStore({ document: document as Document, defaultActor: createOwnerActor("owner-1") }).getDocument();
}

/** The preview a person decides on, from the document on disk. Throws when the request no longer fits it. */
async function previewLines(request: ApprovalRequest, file: string): Promise<string[]> {
  const base = await readBase(file);
  if (documentDigest(base) !== request.base_digest) {
    throw new Error("OUTDATED: the document changed after this proposal was made; ask the agent to reload the document and propose again");
  }
  const preview = new ProposalEngine().previewOperations(base, request.operations);
  if (!preview.ok) throw new Error(`INVALID_PROPOSAL: ${safeText(preview.error.message)}`);
  return [
    `Proposal ${request.proposal_id} from ${safeText(request.actor_id)}, ${safeText(request.created_at)}`,
    `Document "${safeText(base.manifest.title)}" (${safeText(base.manifest.document_id.value)}), revision ${base.manifest.revision}`,
    ...(request.brief ? [`The agent's description (not checked): ${safeText(request.brief)}`] : []),
    "What will change:",
    ...describeChanges(base, preview.value.document),
    ...(preview.value.diff.warnings ? ["Will not show:", ...preview.value.diff.warnings.map((line) => `  ! ${safeText(line)}`)] : []),
    `Operations (${request.operations.length}):`,
    ...request.operations.map((operation, index) => `  ${index + 1}. ${safeText(JSON.stringify(operation))}`),
  ];
}

async function list(channel: ApprovalChannel, file: string, print: (line: string) => void): Promise<void> {
  const requests = channel.requests().map((request) => ({ request, status: statusOf(channel, request.proposal_id) }));
  const open = requests.filter(({ status }) => status === "pending" || status === "expired");
  // A file that cannot be read now says nothing about what was proposed for it; `show` gives the reason.
  const now = open.length > 0 ? await readBase(file).then(documentDigest, () => null) : null;
  const fits = ({ request }: (typeof open)[number]) => now === null || request.base_digest === now;
  const pending = open.filter(fits);
  const outdated = open.filter((entry) => !fits(entry));
  const active = requests.filter(({ status }) => status === "approved");
  print(`Waiting for a decision (${pending.length}):`);
  for (const { request, status } of pending) {
    print(`  ${request.proposal_id}  ${request.operations.length} operation(s), revision ${request.base_revision}, ${safeText(request.created_at)}${status === "expired" ? ", earlier approval expired" : ""}`);
  }
  if (outdated.length > 0) {
    print(`Outdated (${outdated.length}): the document changed after these were made. Ask the agent to reload it and propose again.`);
    for (const { request } of outdated) print(`  ${request.proposal_id}  ${request.operations.length} operation(s), revision ${request.base_revision}, ${safeText(request.created_at)}`);
  }
  print(`Active approvals (${active.length}):`);
  for (const { request } of active) {
    const approval = channel.decision(request.proposal_id)!.approval!;
    print(`  ${request.proposal_id}  scope: ${approval.tool} once, project ${safeText(approval.project_id)}, revision ${approval.expected_revision}; expires ${approval.expires_at}`);
  }
}

/** `mcp approvals list|show|approve|reject|revoke [<proposal>] --file <document>`. Throws with the reason. */
export async function runApprovals(
  args: { action: string; proposalId?: string; file: string },
  terminal: ApprovalTerminal = processTerminal(),
  root?: string,
): Promise<void> {
  const channel = new ApprovalChannel(args.file, root);
  const { print } = terminal;
  if (args.action === "list") return list(channel, args.file, print);
  if (!["show", "approve", "reject", "revoke"].includes(args.action)) throw new Error(`unknown approvals action "${args.action}"`);
  const request = args.proposalId ? channel.request(args.proposalId) : null;
  if (!request) throw new Error(`no such proposal: ${safeText(args.proposalId ?? "(none given)")}`);
  const id = request.proposal_id;
  const status = statusOf(channel, id);
  const now = new Date();

  if (args.action === "show") {
    for (const line of await previewLines(request, args.file)) print(line);
    print(`Status: ${status}`);
    return;
  }
  if (args.action === "reject") {
    if (status !== "pending" && status !== "expired") throw new Error(`the proposal is already ${status}`);
    channel.decide(id, { state: "rejected", decided_at: now.toISOString() });
    print(`Rejected ${id}.`);
    return;
  }
  if (args.action === "revoke") {
    if (status !== "approved") throw new Error(`no active approval to revoke; the proposal is ${status}`);
    channel.decide(id, { ...channel.decision(id)!, state: "revoked", decided_at: now.toISOString() });
    print(`Revoked the approval of ${id}. The agent's next call is refused.`);
    return;
  }

  if (status !== "pending" && status !== "expired") throw new Error(`the proposal is already ${status}`);
  if (!terminal.interactive) {
    throw new Error("NOT_INTERACTIVE: only a person at a terminal can approve; input and output must not be redirected");
  }
  for (const line of await previewLines(request, args.file)) print(line);
  // `request` is what was just shown; the approval is bound to it, not to the file it came from.
  const digest = canonicalJson(request.operations);
  const phrase = `approve ${sha256(digest).slice(0, 6)}`;
  const answer = await terminal.ask(`Type "${phrase}" to let the agent apply exactly this change once in the next ${APPROVAL_TTL_MS / 60_000} minutes: `);
  if (answer.trim() !== phrase) throw new Error("not approved: the typed text does not match");
  // The question can stand for long: what was decided or saved meanwhile, in another terminal, counts.
  const statusNow = statusOf(channel, id);
  if (statusNow !== status) throw new Error(`not approved: the proposal is ${statusNow} by now`);
  await previewLines(request, args.file);
  const expires_at = new Date(Date.now() + APPROVAL_TTL_MS).toISOString();
  channel.decide(id, {
    state: "approved",
    decided_at: new Date().toISOString(),
    approval: {
      id: randomUUID(),
      tool: "apply",
      project_id: request.project_id,
      expected_revision: request.base_revision,
      operations_digest: digest,
      expires_at,
    },
  });
  print(`Approved ${id} until ${expires_at}. Tell the agent to apply it.`);
}

/** `mcp remote list|revoke [<id>] --file <document>`: the accesses given with `mcp serve --http`. */
export function runRemote(args: { action: string; id?: string; file: string }, print: (line: string) => void, root?: string): void {
  const channel = new ApprovalChannel(args.file, root);
  const active = channel.remotes().filter(({ expires_at }) => Date.now() < Date.parse(expires_at));
  if (args.action === "list") {
    print(`Active remote accesses (${active.length}):`);
    for (const access of active) print(`  ${access.id}  ${safeText(access.url)}, since ${safeText(access.started_at)}, until ${safeText(access.expires_at)}`);
    return;
  }
  if (args.action !== "revoke") throw new Error(`unknown remote action "${args.action}"`);
  const chosen = args.id === undefined ? active : active.filter(({ id }) => id === args.id);
  if (chosen.length === 0) throw new Error("no such active remote access");
  for (const { id } of chosen) {
    channel.removeRemote(id);
    print(`Revoked remote access ${id}. Its next request is refused.`);
  }
}
