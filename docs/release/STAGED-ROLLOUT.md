# Staged rollout (DRAFT)

> **DRAFT — pending maintainer approval.** Prepares GO17. The executable model is `packages/platform/src/stagedRollout.ts`; the drill in `packages/platform/src/stagedRollout.test.ts` uses synthetic participants only. No users, release or hosting exist yet. Nothing here authorises publication.

## Stages

| Stage | Who | Moves on when |
|---|---|---|
| `internal` | the maintainers' own test accounts | owner decision after the required number of verified saves |
| `limited` | a small invited group (not yet recruited) | owner decision after the required number of verified saves |
| `expanded` | a wider controlled group | a **separate** publication consent record (out of this process) |

Each step is one decision by the named owner, or by the named deputy while the owner is unavailable (same rule as `docs/security/INCIDENT-RESPONSE-DRAFT.md`). Stages cannot be skipped. The decision needs an `OPEN` GO15 release candidate gate for the same artifact set the rollout was planned for.

## Stop rules

- **Kill switch**: one action turns every rollout flag off for everyone.
- **Save regression** (a save that does not verify): kill switch, rollout halted, rollback required.
- **Suspected data loss**: expansion held until the owner triages it.
- **Confirmed data loss**: expansion stopped; a later "dismissed" triage does not lift it.

## Rollback

1. Kill switch.
2. Open an incident (SE14): private intake, risk class, decision, withdrawal of the release, redacted public description, re-verification.
3. Check that files written by the candidate open in the rescue build (format version and `required_features`). If any file would not open, the rollback is **not** declared done: the rollout stays halted and the files are named.
4. Serve the rescue build; the visible source link (SE02) points to the rescue revision.

## Open decisions (not made here)

- Owner and deputy names, the real number of verified saves per stage, the size and recruitment of the limited group, consent wording for participants: **OPEN — maintainer**.
- The rescue build: no earlier release exists, so the drill uses a synthetic rescue feature set.
