# Security

ThreatLens handles untrusted indicators by design. It is a portfolio project and has not had an independent security audit.

## Reporting a problem

Use **Report a vulnerability** under this repository's Security tab. If that is not available, open an issue that asks for contact without giving details. Please do not post exploit details publicly.

## Controls

| Risk | Control |
|---|---|
| Server-side request forgery | Submitted indicators are never fetched. Outbound calls use a fixed host list, HTTPS only, no redirects and public addresses only |
| DNS rebinding | Connections are pinned to the address that was checked |
| Account takeover | Argon2 hashes, 15-minute access tokens in memory, and rotating refresh tokens in an HttpOnly SameSite cookie with reuse detection |
| Cross-organisation access | Every query is scoped to the caller's organisation. Another tenant's record looks like a missing one |
| Privilege misuse | Viewer, analyst and admin roles checked on the server |
| Evidence tampering | SHA-256 per record and a hash-chained audit log |
| Prompt injection | Records are passed to the model as untrusted data, and citations are checked against what was retrieved |
| Abuse | Rate limits, request size limits and strict input validation |
| Script injection | A content security policy on the bundled deployments |

## Scope

The platform is for defensive work on telemetry you are authorised to use. It does not execute files, scan targets or change any infrastructure. The simulator works only on an in-memory copy.

## Deploying safely

The demo workspace opens without a password. Set `DEMO_MODE=false` and follow the production settings in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) before using real data.
