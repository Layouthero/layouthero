# Incident response policy (DRAFT)

> **DRAFT — pending maintainer/legal approval.** This policy prepares the
> incident process required by SE14; it is not adopted until the maintainer
> approves it. No response SLA is promised. The executable drill
> (`packages/provider/src/incident.ts`) exercises the process with synthetic
> data; the drill protocol is evidence, not a real incident record.

## Private reporting channel

- Intake follows [SECURITY.md](../../SECURITY.md): GitHub private vulnerability
  reporting (`https://github.com/layouthero/layouthero/security/advisories/new`)
  or the maintainer's private contact. No public issue with exploit details,
  credentials or private project data.
- Reports stay private; public advisories use redacted descriptions only
  (secrets, emails, filesystem paths and client/project names removed —
  enforced by `redactPublicDescription`).

## On-call and substitution

- Owner: repository maintainer (on-call).
- Deputy: a designated backup maintainer. **Owner unavailable → deputy
  activates automatically** (drill-tested). The deputy roster and contact
  method are a maintainer decision (OPEN).

## Risk classes

| Class | Example | Response |
|---|---|---|
| critical | active credential leak affecting users, remote code execution in a shipped build | immediate containment, withdrawal, public advisory after redaction |
| high | leaked test/provider credential, parser bypass with data exposure | containment within the on-call window, withdrawal of affected versions |
| medium | limited-scope bug without data exposure | scheduled fix, advisory if warranted |
| low | hardening opportunity | normal backlog |

## Process (drill-tested steps)

1. **intake** — private channel; details kept private.
2. **triage** — assign risk class.
3. **decision** — owner (or deputy) approves containment.
4. **containment** — revoke affected credentials
   (`RevocationManager.revoke(id, "compromise", actor)`), rotate keys per
   `docs/security/CI-PERMISSIONS.md`.
5. **withdrawal** — withdraw affected versions/releases; rollback links must
   resolve to the previous artifact (SE02).
6. **communication** — public advisory drafted from the redacted description;
   no user data, no exploit details beyond coordinated disclosure.
7. **re-verification** — confirm all affected credentials are revoked and
   withdrawn versions are no longer distributed; record decision times.

## Communication rules

- Public descriptions are redacted by construction; the drill asserts secrets,
  emails, paths and client names never appear in public output.
- Coordinate disclosure with the reporter; synthetic fixtures only in public
  evidence (AGENTS.md).

## Open gates (maintainer decisions)

- [ ] Adopt this policy (OPEN — pending maintainer/legal approval).
- [ ] Name the deputy and private contact roster (OPEN).
- [ ] Enable GitHub private vulnerability reporting on the repository (OPEN —
  GitHub settings).
- [ ] Define response time targets per risk class (OPEN — no SLA promised).
