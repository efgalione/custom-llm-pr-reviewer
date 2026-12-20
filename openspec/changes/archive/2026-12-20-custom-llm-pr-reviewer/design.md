# Design

## Context

This is a greenfield Node.js (`>= 20`) ESM TypeScript CLI tool. See `proposal.md` for motivation and scope. No Ollama runtime or AWS cloud services are used; all inference goes directly through `@google/genai`.

## Goals / Non-Goals

**Goals:**
- Provide a clean, modular architecture separating versioned LLM config, schema contract, and CLI execution.
- Guarantee structured JSON output through two layers: Gemini decoding constraints (`responseSchema`) and strict runtime validation (Zod `.strict()`).
- Support deterministic offline testing via dependency injection (`GeminiClientLike`).
- Keep `stdout` strictly machine-readable JSON while logging progress and errors to `stderr`.

**Non-Goals:**
- Direct GitHub/GitLab API integration or posting PR review comments automatically.
- Local model execution (Ollama) or AWS Bedrock integration.
- Multi-file AST indexing beyond the content present in the supplied git diff.
- Automatic git commits or blocking git hooks.

## Decisions

### Decision 1: `@google/genai` SDK directly with `gemini-2.5-flash` and `temperature: 0.1`
- **Rationale:** `@google/genai` is Google's official unified SDK supporting `responseMimeType: 'application/json'` and `responseSchema` natively. `gemini-2.5-flash` offers fast latency and low cost for local PR reviews, and `temperature: 0.1` minimizes variance in severity classification and approval decisions.
- **Alternatives considered:** Ollama (adds local setup/hardware burden, excluded by requirements) and AWS Bedrock (adds cloud IAM overhead, excluded by requirements).

### Decision 2: Explicit dual schema (`ReviewSchema` + `reviewJsonSchema` + `reviewResponseSchema`) with drift test
- **Rationale:** Defining `ReviewSchema` with Zod `.strict()`, a Draft-07 `reviewJsonSchema`, and a typed `@google/genai` `reviewResponseSchema` avoids extra converter dependencies while keeping strict SDK typing. A unit test asserts key and enum parity across all three definitions.
- **Alternatives considered:** Using `zod-to-json-schema` (adds a dependency and can emit keywords incompatible with Gemini's schema subset).

### Decision 3: Safe `execFileSync` git execution with injectable `gitRunner` and `--unpushed` fallback
- **Rationale:** Invoking `git` via `execFileSync` avoids shell injection risks and configures a 10 MB buffer (`MAX_GIT_BUFFER_BYTES`). Injecting `gitRunner` makes `--unpushed` branch resolution (`@{u}` → `origin/HEAD` → `origin/main` → `origin/master`) deterministically unit-testable using merge-base diffs (`<base>...HEAD`).
- **Alternatives considered:** `execSync('git diff')` (spawns an unnecessary shell) and `@{u}`-only lookup (fails on newly created branches that have not been pushed with `-u`).

### Decision 4: Direct-execution guard for testable CLI module
- **Rationale:** Guarding `main()` behind a `fileURLToPath(import.meta.url)` check lets `tests/review.test.ts` import `reviewDiff`, `loadDiffInput`, and `buildReviewPrompt` directly without triggering CLI side effects.
- **Alternatives considered:** Spawning a subprocess for every test (slower and harder to mock the SDK).

### Decision 5: `stderr` for diagnostics, `stdout` for pure JSON
- **Rationale:** Enables piping output directly to `jq` or CI scripts (`npm run review -- samples/sample.diff | jq '.risks'`).

### Decision 6: Unwrap `error.cause` with secret redaction
- **Rationale:** Node.js `fetch` wraps transport and TLS failures inside generic `TypeError: fetch failed` errors. Formatting nested `cause` codes/messages makes issues like `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` immediately actionable while redacting any `?key=...` query parameters.
- **Alternatives considered:** Printing raw `error.stack` or only `error.message` (either noisy/risky or hides the actual root cause).

## Risks / Trade-offs

- [Very large diffs may exceed model context or `MAX_GIT_BUFFER_BYTES`] → Mitigation: fail loudly with a clear error rather than silently truncating security-critical hunks; users can pass targeted `.diff` files.
- [LLM may still miss bugs outside the diff context] → Mitigation: the system instruction explicitly enforces evidence-only analysis and instructs the model to note missing context.
- [Schema drift across Zod, JSON Schema, and Gemini `Schema`] → Mitigation: automated alignment test in `tests/review.test.ts` catches any divergence immediately.
- [Live API key exposure in git] → Mitigation: `.gitignore` excludes `.env` and `.env.*` (except `.env.example`), and unit tests never require a key.
- [TLS certificate errors in local shells (`UNABLE_TO_GET_ISSUER_CERT_LOCALLY`)] → Mitigation: document exporting `NODE_EXTRA_CA_CERTS=/etc/ssl/cert.pem` in shell profiles (`~/.zshrc` / `~/.bashrc`, read before `dotenv`) in `README.md` instead of disabling TLS verification.
