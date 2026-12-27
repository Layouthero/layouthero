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

    override applyBatch(
      batch: Batch,
      actorOverride?: Actor,
      approvalOverride?: Approval,
      beforeCommit?: (next: DocumentSnapshot) => void
    ): CommandResult<ApplyResult> {
      const followed = withFollowingComponents(this.getDocument(), batch.operations);
      this.followWaiting = followed.waiting;
      if (followed.batch.length === batch.operations.length) {
        return super.applyBatch(batch, actorOverride, approvalOverride, beforeCommit);
      }
      const result = super.applyBatch({ ...batch, operations: followed.batch }, actorOverride, approvalOverride, beforeCommit);
      if (result.ok) return { ok: true, value: { ...result.value, operations: followed.batch } };
      return super.applyBatch(batch, actorOverride, approvalOverride, beforeCommit);
    }
  } as FollowingStoreClass;
  return cached;
}

export function createFollowingStore(options: DocumentStoreOptions): DocumentStore & { followWaiting: FollowWait[] } {
  return new (followingStoreClass())(options);
}
