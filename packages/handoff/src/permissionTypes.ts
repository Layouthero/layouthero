// Shared permission decision shape for handoff gates — C6-04.
export type ReadPermissionDecision = { ok: true } | { ok: false; reason: string };
