# Changelog

## [Unreleased]

### Changed

- Releases come from `CHANGELOG.md`: the release job bumps the version, stamps the section with the version and date, and uses it as the GitHub release notes.
- `main` blocks force-pushes and deletions. Direct pushes fail the `main-guard` check.
- GitHub Actions bumped to current majors: checkout v7, setup-node v7.
- The PR workflow no longer repeats the `check` matrix that `ci` already runs on branch pushes; `smoke` and `macos` run without waiting on it.
- CI runs `npm audit --audit-level=high` and fails the run on a high or critical advisory.

## [0.2.0] - 2026-12-20

### Changed

- Smoke test of the changelog-driven release flow.

## [0.1.0] - 2026-12-19

### Added

- Cloudflare Worker + Durable Object relay for Tornos Remote: WebSocket hibernation, single-use pairing codes, hybrid Ed25519 + ML-DSA-65 host auth.

[Unreleased]: https://github.com/aergic-labs/tornos-relay/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/aergic-labs/tornos-relay/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/aergic-labs/tornos-relay/releases/tag/v0.1.0
