# Proposal

## Why

Running the CLI without arguments currently fails if the working tree has no unstaged, staged, or untracked changes, forcing users to remember and pass `--unpushed` to review already-committed local work. Removing `--unpushed` and making unpushed commits the automatic fallback streamlines the default workflow into a single zero-flag command.

## What Changes

- **BREAKING**: Remove the `--unpushed` CLI flag from `parseCliArgs()`, `LoadDiffOptions`, CLI help output, and documentation; passing `--unpushed` now fails as an unknown option.
- Update `loadDiffInput()` so that when no `.diff` file path is provided and the working tree diff (`git diff`, `git diff --cached`, and non-binary untracked files) is empty, it automatically falls back to diffing committed, unpushed changes against `@{u}...HEAD` (falling back to `origin/HEAD`, `origin/main`, or `origin/master`).
- Preserve `--include-lockfiles` across both the primary working-tree diff and the unpushed-commits fallback.
- Update unit tests in `tests/review.test.ts` and usage documentation in `README.md`.

## Capabilities

### New Capabilities
<!-- None -->

### Modified Capabilities
- `pr-diff-review`: Replace the explicit `--unpushed` flag requirement with automatic fallback to unpushed commits when the working tree diff is empty.

## Impact

- `src/index.ts`: `ParsedCliArgs`, `LoadDiffOptions`, `parseCliArgs()`, `loadDiffInput()`, `printHelp()`, `main()`
- `tests/review.test.ts`: CLI argument parsing and diff-loading unit tests
- `README.md`: Usage examples and TLS troubleshooting command
- `openspec/specs/pr-diff-review/spec.md`: Delta spec for `Diff Input Loading` and removal/replacement of `Unpushed Commits Review Flag`
