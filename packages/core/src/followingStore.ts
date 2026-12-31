// The editor's store. Every batch runs through `withFollowingComponents`, so a source that was in step
// with its component follows in the same undo step (C009). A component that does not follow keeps the
// badge the screen already shows; the batch itself is untouched apart from the appended updates. If the
// followed batch is refused, the person's own edit still lands without the updates: the component then
// waits with its badge instead of the edit being lost.
//
// The class is built on first use, not at module load: `commands` and `index` form a cycle, and a class
// extending `DocumentStore` evaluated during that cycle would see it before it exists.
import type { Actor, Approval, ApplyResult, Batch, CommandResult, DocumentStoreOptions } from "./commands";
import type { DocumentSnapshot } from "./snapshot";
import { DocumentStore } from "./commands";
import { withFollowingComponents, type FollowWait } from "./followComponents";

type FollowingStoreClass = new (options: DocumentStoreOptions) => DocumentStore & { followWaiting: FollowWait[] };

let cached: FollowingStoreClass | null = null;

export function followingStoreClass(): FollowingStoreClass {
  if (cached) return cached;
  cached = class FollowingStore extends DocumentStore {
    /** Why components did not follow the last batch, from `withFollowingComponents`. */
    followWaiting: FollowWait[] = [];
    /** What a batch with a key was sent as: said again, it must be the same batch, though its component is in step by now. */
    private readonly sent = new Map<string, { asked: string; operations: Batch["operations"] }>();

    override applyBatch(
      batch: Batch,
      actorOverride?: Actor,
      approvalOverride?: Approval,
      beforeCommit?: (next: DocumentSnapshot) => void
    ): CommandResult<ApplyResult> {
      const key = batch.idempotency_key ? JSON.stringify([(actorOverride ?? batch.actor)?.id ?? null, batch.expected_revision, batch.idempotency_key]) : null;
      const earlier = key === null ? undefined : this.sent.get(key);
      if (earlier && earlier.asked === JSON.stringify(batch.operations)) {
        const again = super.applyBatch({ ...batch, operations: earlier.operations }, actorOverride, approvalOverride, beforeCommit);
        return again.ok ? { ok: true, value: { ...again.value, operations: earlier.operations } } : again;
      }
      const followed = withFollowingComponents(this.getDocument(), batch.operations);
      this.followWaiting = followed.waiting;
      if (followed.batch.length === batch.operations.length) {
        return super.applyBatch(batch, actorOverride, approvalOverride, beforeCommit);
      }
      const result = super.applyBatch({ ...batch, operations: followed.batch }, actorOverride, approvalOverride, beforeCommit);
      if (result.ok && key !== null) this.sent.set(key, { asked: JSON.stringify(batch.operations), operations: followed.batch });
      if (result.ok) return { ok: true, value: { ...result.value, operations: followed.batch } };
      const alone = super.applyBatch(batch, actorOverride, approvalOverride, beforeCommit);
      // The edit landed without the updates: every component that was to follow says why it waits.
      if (alone.ok && !result.ok) {
        const refused = followed.batch.slice(batch.operations.length).flatMap((op) => (op.kind === "UpdateComponent" ? [{ component: op.id, reason: `refused: ${result.error.message}` }] : []));
        this.followWaiting = [...followed.waiting, ...refused];
      }
      return alone;
    }
  } as FollowingStoreClass;
  return cached;
}

export function createFollowingStore(options: DocumentStoreOptions): DocumentStore & { followWaiting: FollowWait[] } {
  return new (followingStoreClass())(options);
}
