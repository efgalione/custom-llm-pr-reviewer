# Proposal

## Why

Manual pull request reviews are slow and inconsistent across security, logic bugs, and maintainability checks, while ad-hoc LLM prompts produce fragile, unstructured output that cannot be safely consumed by scripts or CI workflows. A local TypeScript CLI powered by a versioned Gemini configuration (`@google/genai`) provides fast, reproducible, low-cost PR diff reviews without requiring Ollama or AWS infrastructure.

## What Changes

- Add a local Node.js/TypeScript CLI (`custom-llm-pr-reviewer`) that reads a `.diff` file argument, falls back to unstaged `git diff`, or reviews committed unpushed changes via `--unpushed`.
- Add strict CLI flag validation (`parseCliArgs`), upstream/base-branch resolution (`resolveUnpushedBaseRef`), and safe error cause unwrapping with secret redaction (`formatErrorMessage`).
- Add versioned LLM customization in `src/config/reviewer.config.ts` pinning `gemini-2.5-flash`, `temperature: 0.1`, `responseMimeType: 'application/json'`, and a strict Senior Code Reviewer `systemInstruction`.
- Add a dual schema contract in `src/schemas/review.schema.ts` defining the Zod runtime schema (`ReviewSchema`), standard JSON Schema Draft-07 (`reviewJsonSchema`), and `@google/genai` `responseSchema` (`reviewResponseSchema`) with keys `summary`, `risks`, `releaseNote`, and `approved`.
- Add runtime JSON parsing and strict Zod validation (`parseAndValidateReview`) producing pure pretty-printed JSON on `stdout` and status/error messages on `stderr`.
- Add a realistic sample diff (`samples/sample.diff`) containing security vulnerabilities and code smells for immediate local testing.
- Add mocked Vitest unit tests (`tests/review.test.ts`) verifying config, schema alignment, Zod validation, and Gemini SDK invocation without consuming an API key.
- Add project configuration (`package.json`, `tsconfig.json`, `.env.example`, `.gitignore`) and English-only `README.md` with Mermaid execution flow diagram, `--unpushed` usage, TLS CA troubleshooting note (`NODE_EXTRA_CA_CERTS`), and Antigravity attribution.

## Capabilities

### New Capabilities
- `pr-diff-review`: Local CLI workflow for loading git diffs (from a file path, unstaged `git diff`, or `--unpushed` commits), invoking the customized Gemini model with versioned parameters, emitting structured JSON to `stdout`, and formatting redacted errors on `stderr`.
- `review-output-schema`: Synchronized Zod, JSON Schema Draft-07, and Gemini `responseSchema` contract enforcing structured review fields, severity taxonomy, and strict runtime validation.

### Modified Capabilities
<!-- No existing specs exist yet in this greenfield repository. -->

## Impact

- New files: `src/config/reviewer.config.ts`, `src/schemas/review.schema.ts`, `src/index.ts`, `samples/sample.diff`, `tests/review.test.ts`, `package.json`, `tsconfig.json`, `.env.example`, `.gitignore`, `README.md`.
- Runtime dependencies: `@google/genai`, `dotenv`, `zod`.
- Dev dependencies: `@types/node`, `tsx`, `typescript`, `vitest`, `@fission-ai/openspec`.
- External service: Google Gemini API (`GEMINI_API_KEY` required only for live CLI reviews; unit tests are fully mocked).
