# Contribution licensing — CLA/DCO variants (DRAFT)

> **DRAFT — pending maintainer/legal approval.** This document prepares options
> for a lawyer; it is not an adopted agreement, not legal advice, and grants no
> rights. The choice between variants, the final text and any signature process
> require an explicit maintainer decision and legal review. Nothing here may be
> presented as approved or in force.

Status: prepared for legal review (SE03, M5-03). Repository license remains
AGPL-3.0-only per [LICENSING.md](../../LICENSING.md). Existing CONTRIBUTING.md
policy (original changes under AGPL-3.0-only, contributor retains copyright)
applies until a variant is formally adopted.

## Variant A — Individual CLA with alternative-licensing permission

For contributors willing to let the maintainer offer the contribution under
additional terms (dual licensing). Scope of the grant to be reviewed by counsel:

- Grant: perpetual, worldwide, non-exclusive, royalty-free, irrevocable license
  to the maintainer to use, reproduce, modify, display, perform, sublicense and
  distribute the contribution, **including under alternative license terms**.
- Copyright remains with the contributor; the CLA is a license, not an assignment
  (assignment variant is a separate decision for counsel).
- Contributor represents they have the right to grant the license (own work or
  sufficient employer permission).
- Patent grant scope: to be defined by counsel (e.g. claims necessarily
  infringed by the contribution).
- No obligation on the maintainer to use or distribute the contribution.

## Variant B — DCO-style AGPL-only contribution (no relicensing)

For contributors who only permit AGPL distribution. A `Signed-off-by` line
certifies origin (Developer Certificate of Origin style) and the contribution is
accepted under AGPL-3.0-only **without** any permission for alternative
licensing. Such contributions must never be included in a proprietary or
alternatively-licensed offer (enforced by
`packages/permissions/src/contributions.ts`).

## Choice and confirmation path (maintainer decision — OPEN)

1. Maintainer selects Variant A, Variant B, or both in parallel (per-PR choice).
2. Counsel reviews the selected text, patent scope and employer situations.
3. Signature collection tooling and storage are chosen; signed agreements and
   personal data stay **outside the public repository** (private storage).
4. Until adoption, contributions follow CONTRIBUTING.md (AGPL-only default).

## Rights verification path (company or author)

- **Author-self**: contributor confirms the work is original and personally
  owned; record `rightsVerification: "author-self"`.
- **Employer-authorized**: contributor provides written employer permission
  (company rights holder); record `rightsVerification: "employer-authorized"`
  and a private reference to the signed document (`permissionRef`). The document
  itself is never committed.
- **Unverified**: no confirmation yet → contribution may be accepted as
  AGPL-only if the author-self claim is credible, but is **excluded from any
  alternative offer** until verification completes.

## Data handling

- Public output: anonymized consent matrix only (`contributionId`,
  pseudonymous `contributorRef`, grant class, verification class, eligibility).
- Private: real identities, contact data, signature payloads, signed agreement
  documents. Never published, never included in PRs, issues or evidence files.
- The executable checks in `packages/permissions/src/contributions.test.ts`
  assert that identity and signature data cannot appear in public output.

## Open gates

- [ ] Maintainer decision: CLA vs DCO vs both (OPEN).
- [ ] Legal review and approval of final text (OPEN).
- [ ] Private signature storage selection (OPEN — requires infrastructure decision).
- [ ] Employer permission template review (OPEN).
