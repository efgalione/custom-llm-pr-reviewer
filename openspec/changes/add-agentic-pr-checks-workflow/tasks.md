# Tasks

## 1. Quality, Coverage, and Security Tooling

- [ ] 1.1 Install ESLint, TypeScript ESLint, and `@vitest/coverage-v8` as dev dependencies and verify `npm install` completes cleanly
- [ ] 1.2 Add `eslint.config.mjs` for strict ESM TypeScript (`src/`, `tests/`, `scripts/`) and add `lint`, `coverage`, and `security` (`npm audit --audit-level=high`) scripts in `package.json`; verify `npm run lint`, `npm run coverage`, `npm test`, and `npm run security` execute without configuration errors

## 2. Agentic Remediation Runner

- [ ] 2.1 Define a Zod-validated remediation patch schema and Gemini prompt builder in `src/agentic-checks/remediate.ts` (injectable `GeminiClientLike` and command runner) that enforces path safety (rejecting `.env*`, `.git/`, and `.github/workflows/` edits) and verify `npx tsc --noEmit` passes
- [ ] 2.2 Implement the remediation loop (parse failing check logs, request minimal file patches from Gemini, apply edits, re-run failing checks) and add offline unit tests in `tests/remediate.test.ts` mocking `@google/genai` and subprocesses; verify `npm test` passes
- [ ] 2.3 Add CLI entrypoint `scripts/agentic-fix.ts` (with `execFileSync` / `gh` PR creation helper targeting `--base <pr-head-branch>` without auto-merge) and unit tests covering branch naming, duplicate PR handling, and no-auto-merge flags; verify `npm run build` and `npm test` pass

## 3. GitHub Actions Workflow and Guardrails

- [ ] 3.1 Create `.github/workflows/agentic-pr-checks.yml` triggered on `pull_request` with `concurrency` per PR, `contents: write` and `pull-requests: write` permissions, running `npm ci`, `npm run lint`, `npm run coverage`, `npm test`, and `npm run security`, and verify YAML syntax is valid
- [ ] 3.2 Add the conditional remediation job/step on check failure that skips forked PRs (`github.event.pull_request.head.repo.fork == false`) and remediation branches (`!startsWith(github.head_ref, 'agentic-fix/')`), invokes `scripts/agentic-fix.ts`, and opens a non-auto-merged PR targeting `github.head_ref`
- [ ] 3.3 Update `AGENTS.md` and `README.md` to document `npm run lint`, `npm run coverage`, `npm run security`, and the agentic PR checks workflow; verify `npm run lint`, `npm run build`, `npm run coverage`, `npm test`, and `npx openspec validate add-agentic-pr-checks-workflow --strict` all pass
