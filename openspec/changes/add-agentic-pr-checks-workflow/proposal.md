# Proposal

## Why

Pull requests in this repository currently lack automated CI verification for linting, test coverage, and security scanning, as well as an automated remediation loop when checks fail. Adding an agentic GitHub Actions workflow ensures every PR is validated consistently and, when a check fails, proposes a targeted fix in a separate pull request targeting the analyzed PR's branch without auto-merging.

## What Changes

- Add standard quality and security npm scripts (`lint`, `coverage`, `test`, `security`) along with ESLint configuration and `@vitest/coverage-v8` dev dependency.
- Add a GitHub Actions workflow (`.github/workflows/agentic-pr-checks.yml`) triggered on `pull_request` events that runs lint, coverage, tests, and security scans (`npm audit`).
- Add an agentic remediation script (e.g., under `scripts/` or `src/agentic-checks/` and invoked by the workflow) powered by Gemini (`@google/genai`) that, upon any check failure:
  - Analyzes the failure logs and relevant repository files.
  - Generates and applies minimal code or configuration fixes.
  - Re-runs the failing verification checks locally in the workflow runner.
  - Creates a new branch and opens a pull request via `gh pr create` targeting the analyzed PR's head branch (`--base <pr-head-branch>`), never merging automatically.
- Add safety guardrails to prevent infinite workflow loops, avoid modifying secrets or `.env` files, and skip remediation on forked PRs without write/secret access.

## Capabilities

### New Capabilities
- `agentic-pr-checks`: Automated PR verification pipeline (lint, coverage, test, security scans) with Gemini-powered failure remediation that opens a non-auto-merged fix PR targeting the analyzed PR branch.

### Modified Capabilities
<!-- None: existing pr-diff-review and review-output-schema requirements remain unchanged. -->

## Impact

- **CI/CD**: New `.github/workflows/agentic-pr-checks.yml` workflow requiring `GITHUB_TOKEN` (with `contents: write` and `pull-requests: write` permissions) and `GEMINI_API_KEY` repository secret.
- **Package & Tooling**: `package.json` (`lint`, `coverage`, `security` scripts), `eslint.config.*`, `@vitest/coverage-v8`, `eslint`, and TypeScript ESLint dev dependencies.
- **Codebase**: New remediation runner module and corresponding offline unit tests mocking `@google/genai` and subprocess execution.
- **Documentation**: `AGENTS.md` and `README.md` updates documenting the new scripts and agentic PR checks workflow.
