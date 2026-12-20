# pr-diff-review Specification

## Purpose

Defines the local CLI workflow that accepts a diff file or reads live git changes, invokes a customized Gemini model, and emits validated JSON review output.

## Requirements

### Requirement: Diff Input Loading
The CLI SHALL accept an optional `.diff` file path, or otherwise collect unstaged (`git diff`), staged (`git diff --cached`), and non-ignored untracked changes (`git ls-files --others --exclude-standard`) into one combined diff. Live git diff modes (default and `--unpushed`) SHALL exclude lockfiles by default unless `--include-lockfiles` is passed.

#### Scenario: Reviewing a diff file argument
- **WHEN** the user runs the CLI with a path to a readable, non-empty `.diff` file
- **THEN** the CLI reads that file content as the review input without applying lockfile exclusions

#### Scenario: Defaulting to live git working tree diff
- **WHEN** the user runs the CLI without a file path or `--unpushed` inside a git repository with unstaged, staged, or untracked changes
- **THEN** the CLI combines diffs from `git diff`, `git diff --cached`, and non-empty, non-binary untracked files from `git ls-files --others --exclude-standard` (excluding lockfiles by default) as the review input

#### Scenario: Including lockfiles explicitly
- **WHEN** the user passes `--include-lockfiles` (alone or with `--unpushed`)
- **THEN** the CLI omits the lockfile exclude pathspecs and includes lockfile changes in the git diff

#### Scenario: Missing or empty diff input
- **WHEN** the specified diff file does not exist, is empty, or the working tree has no unstaged, staged, or non-binary untracked changes after lockfile exclusion
- **THEN** the CLI terminates with a non-zero exit code and writes a descriptive error message to `stderr` (mentioning `--include-lockfiles` when lockfiles were excluded)

### Requirement: Versioned Reviewer Configuration
The system SHALL send every review request using a versioned configuration pinning model `gemini-2.5-flash`, `temperature` `0.1`, JSON output MIME type, and a strict Senior Code Reviewer system instruction.

#### Scenario: Model invocation uses versioned settings
- **WHEN** a non-empty diff is submitted for review
- **THEN** the model request includes the configured model name, temperature `0.1`, `application/json` MIME type, system instruction, and structured output schema

### Requirement: API Key Validation
The CLI SHALL require `GEMINI_API_KEY` from the environment (including `.env`) before calling the Gemini API.

#### Scenario: Missing API key
- **WHEN** `GEMINI_API_KEY` is unset or blank during live CLI execution
- **THEN** the CLI exits with a non-zero status code and directs the user to copy `.env.example` to `.env`

### Requirement: Machine-Readable CLI Output
The CLI SHALL write status diagnostics to `stderr` and emit only the pretty-printed validated JSON review object to `stdout`, supporting `--help` and `-h`.

#### Scenario: Successful review output
- **WHEN** the Gemini API returns a schema-compliant JSON review
- **THEN** the CLI writes the formatted JSON object to `stdout` and status messages to `stderr`, exiting with status `0`

#### Scenario: Displaying help
- **WHEN** the user passes `--help` or `-h`
- **THEN** the CLI prints usage instructions without requiring `GEMINI_API_KEY` or a diff input

### Requirement: Unpushed Commits Review Flag
The CLI SHALL support `--unpushed` to diff committed, unpushed changes against the branch upstream (`@{u}...HEAD`), falling back to `origin/HEAD`, `origin/main`, or `origin/master` when no upstream is configured.

#### Scenario: Reviewing unpushed commits with an upstream branch
- **WHEN** the user runs the CLI with `--unpushed` on a branch with a configured upstream tracking branch
- **THEN** the CLI diffs `<upstream>...HEAD` and uses that output as the review input

#### Scenario: Falling back when no upstream is configured
- **WHEN** the user runs the CLI with `--unpushed` on a branch without an upstream tracking branch
- **THEN** the CLI checks `origin/HEAD`, `origin/main`, and `origin/master` in order and diffs `<base>...HEAD`

#### Scenario: Invalid CLI flag combinations
- **WHEN** the user combines `--unpushed` or `--include-lockfiles` with a diff file path, passes an unknown flag, or passes more than one positional file path
- **THEN** the CLI exits with a non-zero status code and writes a clear error message to `stderr`

#### Scenario: No unpushed changes or remote base found
- **WHEN** `--unpushed` yields an empty diff or no upstream or remote base ref exists
- **THEN** the CLI exits with a non-zero status code and writes a descriptive error message to `stderr`

### Requirement: Safe Error Diagnostics
The CLI SHALL unwrap nested error causes (including error codes) when reporting failures to `stderr` and MUST redact any `key` query parameter values from error messages.

#### Scenario: Network or TLS failure reveals root cause
- **WHEN** an API call fails with a wrapped `Error` containing a nested `cause` (such as `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` or `ENOTFOUND`)
- **THEN** the CLI prints both the top-level message and the cause code/message to `stderr` with any `key=...` query parameter replaced by `[REDACTED]`
