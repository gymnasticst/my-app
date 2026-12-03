# Changelog

## [0.4.0] - 2026-12-03

### Added
- Added the OpenCode-derived Effect state engine, typed event bus and Agent domain service.
- Added OpenCode session and message schema contracts, typed session events and session errors.
- Added a SQLite-backed Session Store using the OpenCode Session.Info and Message.Info contracts.
- Added per-session aggregate event sequencing with atomic persistence alongside session projection updates.
- Added create, get, list, rename, append-message, ordered-message retrieval and event-log inspection APIs.
- Added regression tests for session persistence, ordered messages, event sequencing, rename behavior and orphan-message rejection.

### Architecture notes
- Session and message records are schema-validated at the service boundary and stored with explicit millisecond DateTime codecs.
- Durable event records are committed in the same SQLite transaction as session mutations; live PubSub notification occurs after commit.
- This is an incremental core port, not a claim of full OpenCode parity. Session history/projector, fork/revert, compaction, execution lifecycle, application bootstrap integration and removal of legacy backend paths remain incomplete.

### Verification
- GitHub Actions CI passed: typecheck, full test suite (342 tests), build, installer shell validation, public archive installation and uninstall.
- CodeQL workflow passed.
- Linux CI only; macOS runtime verification remains outstanding.
