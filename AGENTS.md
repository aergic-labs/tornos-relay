# AGENTS.md

Tornos Relay — Cloudflare Worker + Durable Object relay for Tornos Remote.

## CI and releases

Trunk-based, PRs required. Branch from `main` for anything behavior-affecting.

- Push a feature branch: `ci` runs typecheck + build on Ubuntu, Node 22.20 and 24.
- Open a PR to `main`: `pr` adds a workerd smoke test and a macOS check. Squash-merge
  titles must be conventional commits.
- Changelog is hand-written. Start a `## [Unreleased]` section at the top of
  `CHANGELOG.md` and add your lines (`### Added` / `### Changed` / `### Fixed`).
  One section only — it accumulates between releases; the release job stamps it
  with the version and date and removes it.
- Merge to `main`: `release` bumps from conventional commits since the last `v*`
  tag (`feat` minor, `fix`/`perf` patch, `BREAKING` major, pre-1.0 minor). No bump
  (`ci:`, `chore:`, `docs:`, `test:`) → nothing publishes, Unreleased just grows.
  With a bump it stamps `## [X.Y.Z] - date`, adds a fresh `## [Unreleased]`, pushes
  `chore(release): vX.Y.Z [skip ci]`, builds the bundle, and uses the stamped section
  as the GitHub Release notes. A `feat`/`fix` with no Unreleased entry fails the job.
- Never hand-edit the version in `package.json`/`package-lock.json`, or add a version
  heading — the release job owns both.
- `main` blocks force-pushes and deletions. Direct pushes aren't blocked — the
  `main-guard` check fails them, so land changes via PR.
- A local GitHub admin token env var is available for API reads; never use in CI.
