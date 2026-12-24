# Security policy

## Supported versions

LayoutHero is pre-alpha. Fixes go to the `main` branch and to the hosted editor; older versions get no separate fixes. Findings about the design of the security are welcome as well.

## Reporting a vulnerability

Do not open a public issue containing exploit details, credentials or private project data.

Use GitHub's [private vulnerability reporting page](https://github.com/layouthero/layouthero/security/advisories/new) if enabled. If unavailable, contact the repository maintainer via a private contact method listed on the maintainer's GitHub profile. If no private channel is available, a public issue may request a secure contact method without disclosing vulnerability details.

Include the affected revision, impact, minimal reproduction, relevant environment and suggested mitigation if known. Redact secrets and personal information. Coordinate disclosure with maintainers; no fixed response or remediation SLA is promised at this stage.

## Security design requirements

- Provider credentials are never stored in exported project files, logged, or exposed to plugins. Prefer server-side or local secure storage and explicit key deletion.
- Remote MCP tools are untrusted; validate inputs and outputs, enforce per-project permissions, and treat retrieved content as data rather than instructions.
- Require explicit authorization for external disclosure, destructive changes and writes outside the project.
- Apply network allowlists and SSRF protections to remote connections; block private/metadata addresses by default on hosted deployments.
- Isolate plugins and local bridges, bound resource consumption, and make agent activity auditable.
- Use synthetic fixtures for public reports and tests.

See [integration design](docs/integrations.md) for planned controls. These are requirements for every change, not a promise that each one is met everywhere today.
