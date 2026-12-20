# AGENTS.md

## 1. Project Purpose
- **Description**: Local CLI tool that reviews `git diff` changes (or a `.diff` file) using a customized Gemini LLM (`@google/genai`) with strict Zod-validated structured JSON output. Powered by Antigravity (at no cost).
- **Main stack**: Node.js (`>= 20`, ESM) / TypeScript (`strict`, `NodeNext`) / `@google/genai` / Zod / Vitest / OpenSpec.
- **Key architecture**:
  - `src/config/reviewer.config.ts` -> Versioned LLM customization (`gemini-2.5-flash`, `temperature: 0.1`, `systemInstruction`).
  - `src/schemas/review.schema.ts` -> Synchronized Zod `.strict()`, JSON Schema Draft-07, and `@google/genai` `responseSchema` contract plus `parseAndValidateReview()`.
  - `src/index.ts` -> CLI entrypoint and testable core functions (`loadDiffInput`, `buildReviewPrompt`, `createGeminiClient`, `reviewDiff`).
  - `samples/` -> Realistic sample diff (`sample.diff`) for local verification.
  - `tests/` -> Vitest unit tests mocking the Gemini SDK (no API key required).
  - `openspec/` -> Spec-driven planning artifacts and capability specifications (`spec-driven` schema).
  - `.agents/skills/` -> Reusable repository OpenSpec Agent Skills (`openspec`, `openspec-propose`, `openspec-apply-change`, `openspec-archive-change`, etc.).

## 2. Essential Commands
Always use these commands to validate changes before marking a task complete:
- **Install dependencies**: `npm install`
- **Local run (dev / help)**: `npm run dev -- --help`
- **Review diff / sample**: `npm run review` or `npm run review -- samples/sample.diff`
- **Linter**: `npm run lint` (ESLint via `eslint.config.mjs`)
- **Typecheck**: `npx tsc --noEmit` (or `npm run build`, which runs `tsc` and emits `dist/`)
- **Tests**: `npm test` (watch mode: `npm run test:watch`)
- **Coverage**: `npm run coverage` (`vitest run --coverage`)
- **Security scan**: `npm run security` (`npm audit --omit=dev --audit-level=high`)
- **Build**: `npm run build`
- **OpenSpec validation**: `npx openspec validate <change-name> --strict`

## 3. Mandatory Agent Workflow
1. **Plan before editing code**: For changes touching more than 2 files or introducing new architecture, present a brief plan first (or propose an OpenSpec change) and wait for confirmation.
2. **Small, incremental changes**: Edit only what is necessary to meet the goal. Do not refactor unrelated code unless required.
3. **Deterministic verification**: After editing code, run `npx tsc --noEmit` / `npm run build` and `npm test` (plus `npx openspec validate --strict` if editing OpenSpec artifacts). Do not close a task if any check fails.
4. **Repository skills**: Before running spec-driven or planning workflows, check the applicable skill in `.agents/skills/*/SKILL.md`.
5. **Keep schemas synchronized**: Whenever modifying review output fields, update `ReviewSchema`, `reviewJsonSchema`, and `reviewResponseSchema` together in `src/schemas/review.schema.ts` and keep the alignment test passing.
6. **Language policy**: Keep all code, comments, documentation, and OpenSpec artifacts in English.

## 4. Code Conventions
- **Style and typing**: Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, `moduleResolution: "NodeNext"`). Use `.js` extensions for relative ESM imports, avoid `any`, and keep core logic pure/injectable (`GeminiClientLike`).
- **Error handling**: Validate inputs and external outputs at boundaries (CLI args, file I/O, `git diff`, `GEMINI_API_KEY`, raw Gemini JSON). Throw clear errors without exposing secrets. Use `execFileSync` (never shell-interpolated `execSync`) for subprocesses.
- **I/O streams**: Write status logs and errors to `stderr`; emit only machine-readable JSON to `stdout`.
- **Naming**: `camelCase` for variables/functions, `PascalCase` for types/interfaces/Zod schemas where idiomatic, `UPPER_SNAKE_CASE` for exported constants (`REVIEWER_CONFIG`, `RISK_SEVERITIES`), dot-delimited or `kebab-case` for filenames (`reviewer.config.ts`, `review.schema.ts`).
- **Commits / PRs**: Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `test:`), atomic changes, and a concise description of *why*. Do not commit unless explicitly asked.

## 5. Guardrails (What NOT to do)
- **Never** read, modify, or print `.env` files, API keys, private keys, or credentials.
- **Do not** install new dependencies without justifying why existing packages are insufficient.
- **Do not** modify generated files (`dist/`), `package-lock.json`, or archived OpenSpec records unless explicitly requested.
- **Do not** execute destructive commands (`rm -rf`, forced Git resets, deleting branches/history).
- **Do not** add Ollama or AWS dependencies/integrations unless requirements change explicitly.
- **Do not** call the live Gemini API in unit tests; always mock `models.generateContent`.

## 6. Definition of Done
- [ ] Code meets the requested requirements and follows repository conventions (English-only comments/docs, strict ESM TypeScript).
- [ ] Relevant unit tests in `tests/` exist or were updated (mocked offline, no API key required).
- [ ] `npm run build` and `npm test` pass with zero errors (and `npx openspec validate --strict` if `openspec/` changed).
- [ ] If review schema fields changed, `ReviewSchema`, `reviewJsonSchema`, and `reviewResponseSchema` remain synchronized.
- [ ] Concise final summary listing touched files, key decisions, and how to test locally.
