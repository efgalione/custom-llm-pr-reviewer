# Tasks

## 1. Project Setup and Tooling

- [x] 1.1 Create `package.json` with `dev`, `build`, `start`, `test`, `test:watch`, and `review` scripts, plus `tsconfig.json`, `.env.example`, and `.gitignore`; verify `node_modules/` and `dist/` remain untracked via `git status -s`.
- [x] 1.2 Install runtime dependencies (`@google/genai`, `dotenv`, `zod`) and dev dependencies (`@types/node`, `tsx`, `typescript`, `vitest`, `@fission-ai/openspec`); verify installation completes with exit code `0`.

## 2. Versioned Reviewer Configuration and Schema Contract

- [x] 2.1 Implement `src/config/reviewer.config.ts` pinning `gemini-2.5-flash`, `temperature: 0.1`, `responseMimeType: 'application/json'`, and the strict Senior Code Reviewer `systemInstruction`; verify via `REVIEWER_CONFIG` assertions in `tests/review.test.ts`.
- [x] 2.2 Implement `src/schemas/review.schema.ts` with `ReviewSchema` (Zod `.strict()`), `reviewJsonSchema` (Draft-07), `reviewResponseSchema` (`@google/genai` `Schema`), and `parseAndValidateReview()`; verify key/enum parity and validation error paths in `tests/review.test.ts`.

## 3. CLI Implementation and Sample Fixture

- [x] 3.1 Implement `src/index.ts` supporting diff file arguments, `git diff` fallback via `execFileSync`, API key validation, `--help`/`-h`, pure JSON on `stdout`, and diagnostics on `stderr`; verify CLI help via `npm run dev -- --help` and `node dist/index.js --help`.
- [x] 3.2 Add `samples/sample.diff` with realistic security vulnerabilities and code smells; verify `loadDiffInput('samples/sample.diff')` passes in `tests/review.test.ts`.
- [x] 3.3 Add `--unpushed` flag, `parseCliArgs()`, and `resolveUnpushedBaseRef()` (`@{u}` → `origin/HEAD` → `origin/main` → `origin/master`) with injectable `gitRunner`; verify via `npm run dev -- --help` and unit tests in `tests/review.test.ts`.
- [x] 3.4 Add `formatErrorMessage()` unwrapping nested `error.cause` codes/messages while redacting `?key=...` secrets; verify via `formatErrorMessage` tests in `tests/review.test.ts`.

## 4. Testing, Build, and Documentation

- [x] 4.1 Add mocked Vitest unit tests in `tests/review.test.ts` covering config, schema alignment, Zod validation, CLI arg parsing, unpushed ref resolution, error cause redaction, diff loading, and mocked Gemini SDK calls; verify `npm test` passes (26/26).
- [x] 4.2 Verify strict TypeScript compilation passes with zero errors via `npm run build`.
- [x] 4.3 Add English-only `README.md` with Mermaid execution flow diagram, installation and usage instructions (including `--unpushed`), TLS `NODE_EXTRA_CA_CERTS` troubleshooting note, example JSON output, and Antigravity attribution; verify no Spanish characters remain across tracked project files.

## Workflow follow-up

- Live Gemini end-to-end verification succeeded against `/tmp/my-changes.diff` and `npm run review -- --unpushed` (using `NODE_EXTRA_CA_CERTS=/etc/ssl/cert.pem`).
- Commit the `--unpushed`, error diagnostic, `README.md`, and OpenSpec updates when ready.
- Archive the `custom-llm-pr-reviewer` change via `openspec archive custom-llm-pr-reviewer` when ready.
