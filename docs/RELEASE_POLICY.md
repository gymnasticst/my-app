# Release policy

CodeAgent ships under the product name `CodeAgent` and CLI command `ca`.
The package version in `package.json` is the single version source.

## Versioning rule

Every substantial, user-visible or architectural change must be delivered as a
versioned release. A substantial change includes (but is not limited to):

- a new or replaced architecture/runtime subsystem;
- a material TUI route, dialog, composer, navigation or interaction milestone;
- a backend, provider, model-catalog, storage, API or security-boundary milestone;
- a distribution or installer behavior change that affects installed users.

Use semantic versioning:

- **PATCH** for compatible fixes and small hardening changes;
- **MINOR** for substantial backward-compatible features or completed architecture milestones;
- **MAJOR** only for intentional breaking changes to the public CLI/config/data/API contract.

Do not bump the version for every small internal commit. Group coherent changes into a release, but do not accumulate multiple major milestones without a release.

## Required release sequence

1. Finish the implementation and update the source-to-port ledger.
2. Add regression, integration and relevant PTY/installer tests.
3. Pass typecheck, full test suite, build, installer checks and all required CI/security workflows.
4. Review the diff and verify that no legacy runtime path has been reintroduced.
5. Update `package.json`, lockfile, changelog/release notes and user-facing version references together.
6. Create an annotated Git tag `vX.Y.Z` pointing to the verified commit.
7. Let `.github/workflows/release.yml` rerun release qualification and publish the GitHub Release for that tag with generated notes; add migration notes and known limitations where needed.
8. Verify the release asset/tag and test installation/upgrade from the published release.

A release must never be created from an unverified or failing commit. If a platform
or optional external scanner is not configured, record that fact explicitly; do
not describe a skipped check as a passed scan.

## Release notes

Each release must state:
- user-visible changes;
- architecture domains completed and their evidence;
- migrations/configuration changes and rollback guidance;
- known gaps against the pinned OpenCode revision;
- checks actually run, including skipped checks and their reasons.

## Parity claims

A version number or GitHub Release is not evidence of OpenCode parity. The
project may claim full parity only when every applicable acceptance criterion
in issue #25 and `docs/OPENCODE_PARITY.md` has reproducible evidence and all
legacy UI/backend runtime paths have been removed.
