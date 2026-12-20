# Design

## Context

See [proposal.md](./proposal.md) for motivation and scope. Currently, `custom-llm-pr-reviewer` has `build` (`tsc`), `test` (`vitest run`), and `eval` scripts in `package.json`, with no ESLint configuration, no coverage script, no security audit script, and no `.github/workflows/` CI definitions. The project uses Node.js `>= 20`, strict ESM TypeScript (`NodeNext`), `@google/genai`, Zod, and Vitest.

## Goals / Non-Goals

**Goals:**
- Standardize local and CI quality gates via npm scripts: `lint` (ESLint), `test` (`vitest run`), `coverage` (`vitest run --coverage` with `@vitest/coverage-v8`), and `security` (`npm audit --audit-level=high`).
- Run all four checks automatically in `.github/workflows/agentic-pr-checks.yml` on `pull_request` events.
- When any check fails on a same-repo PR, invoke a Gemini-powered remediation script (`@google/genai`) that inspects failure logs and relevant files, writes minimal fixes, re-runs checks to verify, pushes a dedicated fix branch, and opens a PR via `gh pr create --base <head_ref>` without auto-merging.
- Keep the remediation runner testable offline by injecting the Gemini client and command runner.

**Non-Goals:**
- Automatically merging remediation PRs or pushing commits directly to the analyzed PR's head branch.
- Supporting automatic remediation PR creation from untrusted external forks (forks lack write tokens and `GEMINI_API_KEY`).
- Modifying existing `pr-diff-review` CLI behavior or `ReviewSchema` output contracts.

## Decisions

1. **GitHub Actions workflow + TypeScript remediation runner (`scripts/agentic-fix.ts` or `src/agentic-checks/`)**
   - *Rationale*: Running checks as standard `npm run` steps in GitHub Actions gives native check annotations and fast execution, while delegating failure analysis and patching to a TypeScript module using the project's existing `@google/genai` + Zod stack keeps the codebase cohesive and unit-testable with Vitest.
   - *Alternatives considered*: Pure bash/prompt glue inside YAML (harder to test, brittle JSON parsing) or `gh-aw` markdown workflows (adds external CLI dependency not in `package.json`).

2. **ESLint flat config (`eslint.config.mjs`) + `@vitest/coverage-v8` + `npm audit`**
   - *Rationale*: ESLint 9+ flat config with `typescript-eslint` fits strict ESM TypeScript cleanly; `@vitest/coverage-v8` integrates directly with Vitest; `npm audit --audit-level=high` provides zero-setup dependency security scanning.
   - *Alternatives considered*: `tsc --noEmit` alone as lint (misses style/unused-import rules), or external SAST tools like Semgrep (heavier CI setup; can be added later as an extra step in `npm run security`).

3. **Targeted PR (`--base <pr-head-branch>`) instead of direct push to PR branch**
   - *Rationale*: Explicitly required so the PR author/maintainer reviews and merges the fix manually. Uses a deterministic branch name (e.g., `agentic-fix/pr-<number>`) with `gh pr create --base "$HEAD_REF"`.

4. **Loop prevention & safety boundaries**
   - *Rationale*: Skip remediation if `github.head_ref` starts with `agentic-fix/`, if `github.event.pull_request.head.repo.fork == true`, or if `GEMINI_API_KEY` is unset. Validate that Gemini-proposed file edits stay within the repo root and never touch `.env*`, `.git/`, or `.github/workflows/`.

## Risks / Trade-offs

- **LLM-generated fixes may be incomplete or incorrect** → Re-run the full verification suite (`lint`, `coverage`, `test`, `security`) after applying edits; only open a remediation PR if re-verification passes (or clearly fail the workflow without opening a broken PR).
- **Concurrent runs on rapid PR pushes** → Use GitHub Actions `concurrency` group per PR (`agentic-pr-checks-${{ github.event.pull_request.number }}`) with `cancel-in-progress: true` to avoid stale fix branches.
- **`npm audit` transient advisories** → Configure `--audit-level=high` to avoid blocking PRs on low/informational noise while catching actionable vulnerabilities.
