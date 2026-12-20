# AGENTS.md

Tornos Relay — Cloudflare Worker + Durable Object relay for Tornos Remote.

## CI and releases

Trunk-based, PRs required. Branch from `main` for anything behavior-affecting.

- Push a feature branch: `ci` runs typecheck + build on Ubuntu, Node 22.20 and 24.
- Open a PR to `main`: `pr` adds a workerd smoke test and a macOS check. Squash-merge
  titles must be conventional commits.
- Every change gets a changelog line, CI and tooling included. Write it under
  `## [Unreleased]` in `CHANGELOG.md` (`### Added` / `### Changed` / `### Fixed`).
  A PR check fails when `CHANGELOG.md` is untouched.
- `feat:`, `fix:`, `perf:`, and `BREAKING` commits cut a release: the job bumps the
  version (`feat` minor, `fix`/`perf` patch, `BREAKING` major, pre-1.0 minor), stamps
  that section with the version and date, removes it, and uses it as the GitHub
  release notes. A bump with no entry fails the job.
- `ci:`, `chore:`, `docs:`, and `test:` commits don't: the job skips and your lines
  wait under `[Unreleased]` for the next release to stamp them.
- That release also pushes `chore(release): vX.Y.Z [skip ci]` and builds the bundle.
- Never hand-edit the version in `package.json`/`package-lock.json`, or add a version
  heading — the release job owns both.
- `main` blocks force-pushes and deletions. Direct pushes aren't blocked — the
  `main-guard` check fails them, so land changes via PR.
- A local GitHub admin token env var is available for API reads; never use in CI.
