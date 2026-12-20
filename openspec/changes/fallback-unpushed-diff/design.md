# Design

## Context

`src/index.ts` currently exposes `--unpushed` in `parseCliArgs()` and `LoadDiffOptions`, branching inside `loadDiffInput()` between `collectWorkingTreeDiff()` and `resolveUnpushedBaseRef()` + `git diff <base>...HEAD`. See `proposal.md` for motivation.

## Goals / Non-Goals

**Goals:**
- Remove `--unpushed` from CLI parsing, `LoadDiffOptions`, help text, and documentation.
- Automatically fall back to unpushed commits (`<base>...HEAD`) inside `loadDiffInput()` when `collectWorkingTreeDiff()` returns empty.
- Preserve `--include-lockfiles` behavior in both primary and fallback diff modes.
- Produce clear, actionable error messages when both working tree and unpushed fallback fail or yield empty diffs.

**Non-Goals:**
- Changing `resolveUnpushedBaseRef()` ref resolution order (`@{u}` -> `origin/HEAD` -> `origin/main` -> `origin/master`).
- Changing `collectWorkingTreeDiff()` behavior or lockfile exclusion pathspecs.
- Adding a new flag to disable the fallback.

## Decisions

- **Fallback trigger on empty working tree diff (not on git command errors)**:
  - *Decision*: Trigger the unpushed-commits fallback only when `collectWorkingTreeDiff()` succeeds and returns an empty string `""`. If `collectWorkingTreeDiff()` throws (e.g., not in a git repository), surface that error immediately rather than masking it with ref-resolution errors.
  - *Alternative considered*: Catching `collectWorkingTreeDiff()` errors and falling back. Rejected because if `git diff` fails due to not being a git repository or a broken git binary, `resolveUnpushedBaseRef()` would also fail and produce a more confusing error.
- **Combined error reporting when fallback fails**:
  - *Decision*: If `collectWorkingTreeDiff()` is empty and `resolveUnpushedBaseRef()` throws or `git diff <base>...HEAD` returns empty, throw an error that explains both that the working tree diff was empty (with the `--include-lockfiles` hint when applicable) and why the unpushed fallback produced no diff or could not resolve a base ref.
  - *Alternative considered*: Letting `resolveUnpushedBaseRef()`'s raw error bubble up unchanged. Rejected because users with a clean working tree and no remote tracking branch benefit from seeing both the working-tree status (including the `--include-lockfiles` note) and the missing upstream/remote base explanation.

## Risks / Trade-offs

- **Breaking change for callers passing `--unpushed` or `{ unpushed: true }`** -> Update `tests/review.test.ts`, `printHelp()`, and `README.md` in the same change; `--unpushed` will fail fast as an unknown option.
- **Empty working tree on a branch with no remote** -> Users without a configured upstream or `origin/*` branch will see an error explaining that both working tree diff and unpushed fallback had no changes/base ref, guiding them to modify files or pass a `.diff` file path.
