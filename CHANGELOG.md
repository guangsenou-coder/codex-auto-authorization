# Changelog

## 3.6.1 - Share-import / launcher compatibility

- Strict HTTP/JSON/service/version/capability checks before reusing a running local service.
- Incompatible or unrelated listeners produce a clear finite message without opening the wrong parser, spawning a conflicting app, or stopping active work.
- Explicit shutdown waits for both OAuth and web-check queues. Stale launcher state cannot terminate a process when no service is listening.
- Regression tests for escaped HTTPS schemes, trailing NBSP/ordinary whitespace, password preservation, mixed legacy/four-field rows, and preview privacy.
- Source and portable builds use the same launcher logic; only runtime paths differ.

### Verification scope

The Windows source test suite, UI tests, independent portable extraction, strict launcher mocks, and local HTTP preview have been exercised with synthetic records. No real account credentials are included. These checks do not establish third-party account availability or future upstream login compatibility.
