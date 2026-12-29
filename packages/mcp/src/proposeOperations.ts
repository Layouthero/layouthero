// One proposal from a list of operations: what `propose` does with an agent's commands, and the tools that plan
// their own commands (documentWide.ts) do with those. Nothing changes until a person approves and `apply` runs.
import { canonicalJson, type DocumentStore, type Operation } from "@layouthero/core";
import type { ProposalEngine } from "@layouthero/proposal";
import { addsId, withholding, WITHHELD_REFUSAL, type Withholding } from "./withhold";
import { unheld } from "./unheld";
import type { BuildDefaultToolsOptions } from "./types";

/** The warnings an agent may hear: a warning names the layer it is about, and a withheld one is not named. */
export const mayBeSaid = (warnings: readonly string[] | undefined, withheld: Withholding): { warnings?: string[] } => {
  const told = warnings?.filter((line) => !withheld.mentions(line)) ?? [];
  return told.length > 0 ? { warnings: told } : {};
};

export function proposeOperations(
  store: DocumentStore,
  engine: ProposalEngine,
  options: BuildDefaultToolsOptions,
  ops: Operation[],
  brief: string,
) {
  const approvalGate = options.approval;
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
    requires_approval: Boolean(approvalGate && approvalGate.require_approval !== false),
    ...(approvalGate?.ttl_ms !== undefined ? { approval_ttl_ms: approvalGate.ttl_ms } : {}),
    ...(approvalGate?.issued_by ? { approval_issued_by: approvalGate.issued_by } : {}),
  };
}
