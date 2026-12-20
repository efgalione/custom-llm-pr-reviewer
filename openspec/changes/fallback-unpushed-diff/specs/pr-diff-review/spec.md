# Spec Delta

## MODIFIED Requirements

### Requirement: Diff Input Loading
The CLI SHALL accept an optional `.diff` file path, or otherwise collect unstaged (`git diff`), staged (`git diff --cached`), and non-ignored untracked changes (`git ls-files --others --exclude-standard`) into one combined diff. Live git diff modes (working-tree diff and unpushed-commits fallback) SHALL exclude lockfiles by default unless `--include-lockfiles` is passed.

#### Scenario: Reviewing a diff file argument
- **WHEN** the user runs the CLI with a path to a readable, non-empty `.diff` file
- **THEN** the CLI reads that file content as the review input without applying lockfile exclusions

#### Scenario: Defaulting to live git working tree diff
- **WHEN** the user runs the CLI without a file path inside a git repository with unstaged, staged, or untracked changes
- **THEN** the CLI combines diffs from `git diff`, `git diff --cached`, and non-empty, non-binary untracked files from `git ls-files --others --exclude-standard` (excluding lockfiles by default) as the review input

#### Scenario: Including lockfiles explicitly
- **WHEN** the user passes `--include-lockfiles` without a diff file path
- **THEN** the CLI omits the lockfile exclude pathspecs and includes lockfile changes in both the working tree diff and any unpushed-commits fallback

#### Scenario: Missing or empty diff input
- **WHEN** the specified diff file does not exist, is empty, or both the working tree diff and unpushed-commits fallback yield no changes after lockfile exclusion (or fallback ref resolution fails)
- **THEN** the CLI terminates with a non-zero exit code and writes a descriptive error message to `stderr` (mentioning `--include-lockfiles` when lockfiles were excluded)

## ADDED Requirements

### Requirement: Unpushed Commits Fallback
When no `.diff` file path is provided and the working tree diff is empty, the CLI SHALL automatically fall back to diffing committed, unpushed changes against the branch upstream (`@{u}...HEAD`), or `origin/HEAD`, `origin/main`, or `origin/master` in order when no upstream is configured.

#### Scenario: Falling back to unpushed commits with an upstream branch
- **WHEN** the user runs the CLI without a file path in a clean working tree on a branch with a configured upstream tracking branch and unpushed commits
- **THEN** the CLI diffs `<upstream>...HEAD` (applying lockfile exclusions unless `--include-lockfiles` is set) and uses that output as the review input

#### Scenario: Falling back to origin base when no upstream is configured
- **WHEN** the user runs the CLI without a file path in a clean working tree on a branch without an upstream tracking branch
- **THEN** the CLI checks `origin/HEAD`, `origin/main`, and `origin/master` in order and diffs `<base>...HEAD`

#### Scenario: Rejecting removed --unpushed flag and invalid flag combinations
- **WHEN** the user passes `--unpushed`, combines `--include-lockfiles` with a diff file path, passes an unknown flag, or passes more than one positional file path
- **THEN** the CLI exits with a non-zero status code and writes a clear error message to `stderr`

## REMOVED Requirements

### Requirement: Unpushed Commits Review Flag
**Reason**: Passing `--unpushed` manually is unnecessary when unpushed-commit diffing is the automatic fallback for an empty working tree diff.
**Migration**: Run `npm run review` without `--unpushed`; when the working tree has no unstaged, staged, or untracked changes, the CLI automatically falls back to unpushed commits.
