# Security and private data

## Intended deployment

This is a Windows local-only workbench. Keep its listener on loopback. Do not expose it through port forwarding, a reverse proxy, or a shared server. It stores sensitive authentication material for the current Windows user and is not a multi-user hosted service.

## Never publish

Do not commit or attach actual account/password rows, TOTP seeds, mailbox bearer URLs, access/refresh/ID tokens, browser cookies, personal databases, DPAPI files, exported authorization JSON, screenshots containing credentials, or unredacted logs. A `.gitignore` is only a guardrail: check every staged file and every release asset before publishing.

DPAPI protection depends on the original Windows user context. It is not a promise that exported tokens or every local backup is safe to share. Keep runtime data and exports outside this repository.

## Reporting a problem

Public bug reports must contain only synthetic examples, version information, finite error codes, and redacted screenshots. Do not post private evidence to a public Issue or Pull Request. Contact the repository owner privately to arrange a minimal, redacted report before sending sensitive details. No real credentials are needed to reproduce the import parser or launcher tests.

## Authentication boundaries

The program does not bypass CAPTCHAs or browser identity challenges. Pending email/browser verification and timeouts are not proof of deactivation. A login or authorization is successful only after its official identity checks finish; code submission alone is not success.

If a credential was disclosed, revoke or rotate it through the relevant official service before sharing further diagnostic information.
