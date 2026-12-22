# Changelog

## [0.2.1] - 2026-12-22

### Changed

- Releases come from `CHANGELOG.md`: the release job bumps the version, stamps the section with the version and date, and uses it as the GitHub release notes.
- `main` blocks force-pushes and deletions. Direct pushes fail the `main-guard` check.
- GitHub Actions bumped to current majors: checkout v7, setup-node v7.
- The PR workflow no longer repeats the `check` matrix that `ci` already runs on branch pushes; `smoke` and `macos` run without waiting on it.
- CI runs `npm audit --audit-level=high` and fails the run on a high or critical advisory.

### Fixed

- Added CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer` on relay UI assets, plus `Origin` checks on `/ws/client` and POST `/api/pair`, `/api/bootstrap`, and `/api/logout`.
- Added global pair/bootstrap rate-limit buckets alongside per-IP buckets so spoofed `X-Forwarded-For` headers can't bypass lockouts, and capped request bodies (16 KB), WebSocket frames (2 MB), and pending unauthenticated host sockets (8).
- Relay UI reuses finished message DOM nodes instead of wiping and re-parsing the whole transcript on every delta, reconnects immediately on mobile wake/online, ignores stale socket close events, preserves composer text when slash commands are blocked, and hardens HTML escaping and markdown placeholders.

## [0.2.0] - 2026-12-20

### Changed

- Smoke test of the changelog-driven release flow.

## [0.1.0] - 2026-12-19

### Added

- Cloudflare Worker + Durable Object relay for Tornos Remote: WebSocket hibernation, single-use pairing codes, hybrid Ed25519 + ML-DSA-65 host auth.

[Unreleased]: https://github.com/aergic-labs/tornos-relay/compare/v0.2.1...HEAD
[0.2.1]: https://github.com/aergic-labs/tornos-relay/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/aergic-labs/tornos-relay/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/aergic-labs/tornos-relay/releases/tag/v0.1.0
