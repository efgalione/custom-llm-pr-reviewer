# LLM-Powered PR Reviewer

> **Powered by Antigravity** — built and tested at no cost.

Local CLI tool written in **TypeScript (Node.js)** to review code changes (`git diff` or a `.diff` file) using a **customized LLM via the official Gemini API (`@google/genai`)**, with no Ollama or AWS services required.

Built with three reliability layers:
1. **Versioned customization** (`src/config/reviewer.config.ts`): strict Senior Code Reviewer `systemInstruction`, `temperature: 0.1`, and `gemini-2.5-flash`.
2. **Native Structured Output** (`src/schemas/review.schema.ts`): Gemini SDK `responseSchema` plus its standard JSON Schema Draft-07 equivalent.
3. **Runtime validation** using **Zod**, paired with deterministic **Vitest** unit tests that mock the Gemini SDK (no API key required).

## Execution Flow

```mermaid
flowchart TD
    A["CLI Input (.diff file or git diff)"] --> B["loadDiffInput()"]
    B --> C["buildReviewPrompt()"]
    D["REVIEWER_CONFIG (model, temperature, systemInstruction)"] --> E["Gemini API (@google/genai)"]
    F["reviewResponseSchema (Structured Output)"] --> E
    C --> E
    E --> G["Raw JSON response"]
    G --> H["parseAndValidateReview() (JSON.parse + Zod)"]
    H -->|Valid| I["stdout: Pretty JSON"]
    H -->|Invalid| J["Descriptive error (exit code 1)"]
```

## AI & Agentic Design Patterns

- **LLM-as-a-Judge (`evals/`)**: Evaluates PR review findings, severity accuracy, and structured JSON output against test cases.
- **Reflection**: Agentic CI remediation inspects lint, test, coverage, and security failures, applies fixes, and re-runs checks.
- **Tool Use**: Runs external CLI commands and GitHub workflows (`.github/workflows/agentic-pr-checks.yml`) to validate changes and open remediation PRs.
- **Human-in-the-Loop (HITL)**: Remediation PRs are never auto-merged and require human review.

## Project Structure

```text
custom-llm-pr-reviewer/
├── src/
│   ├── config/
│   │   └── reviewer.config.ts   # Versioned LLM customization
│   ├── schemas/
│   │   └── review.schema.ts     # Zod + JSON Schema + Gemini responseSchema
│   └── index.ts                 # CLI and testable core functions
├── samples/
│   └── sample.diff              # Realistic diff with bugs & code smells
├── tests/
│   └── review.test.ts           # Vitest unit tests mocking @google/genai
├── .env.example                 # Template with GEMINI_API_KEY=
├── .gitignore
├── package.json
├── tsconfig.json
└── README.md
```

## Requirements

- **Node.js** `>= 20`
- **Git** (when reviewing live `git diff`)
- A **Gemini API Key** from [Google AI Studio](https://aistudio.google.com/apikey) (only needed for live reviews; unit tests do not require it).

## Installation

```bash
npm install
cp .env.example .env
# Edit .env and set GEMINI_API_KEY=
```

## Usage

```bash
# 1. Run unit tests (no API key required)
npm test

# 2. Build TypeScript into dist/
npm run build

# 3. Review the included sample diff
npm run review -- samples/sample.diff

# 4. Review working tree changes (unstaged, staged, untracked), falling back to unpushed commits if clean
npm run review

# 5. Include lockfiles (package-lock.json, yarn.lock, pnpm-lock.yaml, npm-shrinkwrap.json)
npm run review -- --include-lockfiles

# 6. Run in dev mode or display CLI help
npm run dev -- --help

# 7. Run the live LLM evaluation suite (requires GEMINI_API_KEY)
npm run eval
```

> **Tip:** Status logs, token/latency metrics, and large-diff warnings go to `stderr` while pure JSON goes to `stdout`, making it easy to pipe into tools like `jq`:
> ```bash
> npm run review -- samples/sample.diff | jq '.approved'
> ```
> By default, diffs larger than `120000` characters are rejected before calling Gemini; override via `PR_REVIEWER_MAX_DIFF_CHARS=<number>`.

### Troubleshooting: TLS Certificate Error (`UNABLE_TO_GET_ISSUER_CERT_LOCALLY`)

If Node.js fails with:

```text
[pr-reviewer] Error: fetch failed (cause: UNABLE_TO_GET_ISSUER_CERT_LOCALLY: unable to get local issuer certificate)
```

pass the system CA certificate bundle via `NODE_EXTRA_CA_CERTS` (on macOS, `/etc/ssl/cert.pem`):

```bash
NODE_EXTRA_CA_CERTS=/etc/ssl/cert.pem npm run review
```

To make it permanent in your shell (`~/.zshrc` or `~/.bashrc`):

```bash
export NODE_EXTRA_CA_CERTS="/etc/ssl/cert.pem"
```

> **Note:** Set `NODE_EXTRA_CA_CERTS` in your shell environment, not inside `.env` — Node.js reads it at process startup before `dotenv` loads `.env`. If you are behind a corporate proxy or VPN with a custom root CA, point `NODE_EXTRA_CA_CERTS` to that `.pem` file instead. Never disable TLS verification with `NODE_TLS_REJECT_UNAUTHORIZED=0`.

## Example JSON Output

```json
{
  "summary": "This change introduces a critical SQL injection vulnerability, a hardcoded JWT secret fallback, secret logging, unvalidated discount math, and a silent catch block.",
  "risks": [
    {
      "severity": "CRITICAL",
      "description": "findUserByEmail interpolates untrusted email input directly into the SQL query string, enabling SQL injection.",
      "suggestion": "Restore the parameterized query: db.query('SELECT id, email, role, discount_percent FROM users WHERE email = $1', [email])."
    },
    {
      "severity": "HIGH",
      "description": "JWT_SECRET falls back to a hardcoded string ('dev-fallback-secret-123') when the environment variable is unset.",
      "suggestion": "Fail fast at startup if process.env.JWT_SECRET is missing."
    },
    {
      "severity": "HIGH",
      "description": "issueSessionToken logs the full user payload and JWT_SECRET in plaintext.",
      "suggestion": "Remove the secret and sensitive payload fields from logs; log only the user ID if needed."
    },
    {
      "severity": "MEDIUM",
      "description": "calculateFinalPrice does not validate that discountPercent is within [0, 100] or that price is non-negative.",
      "suggestion": "Validate price >= 0 and clamp or reject discount values outside 0..100."
    },
    {
      "severity": "LOW",
      "description": "deactivateUser silently swallows all exceptions, hiding database errors.",
      "suggestion": "Log the caught error with context before returning false or rethrow it."
    }
  ],
  "releaseNote": "Adds discount calculation, JWT session token issuing, and user deactivation helpers (blocked on security fixes).",
  "approved": false
}
```

## Agentic PR Checks Workflow

Pull requests run [agentic-pr-checks.yml](.github/workflows/agentic-pr-checks.yml), which executes:

- `npm run lint` (ESLint)
- `npm run coverage` (Vitest V8 coverage)
- `npm test` (Vitest unit tests)
- `npm run security` (`npm audit --omit=dev --audit-level=high`)

If any check fails on a same-repository PR (and `GEMINI_API_KEY` is configured in repository secrets), `scripts/agentic-fix.ts` analyzes the failure logs with Gemini, applies minimal fixes, re-runs all checks, and opens a separate remediation PR targeting the analyzed PR's branch (`agentic-fix/pr-<number>`). Remediation PRs are **never auto-merged**, and forked PRs or `agentic-fix/` branches skip remediation to prevent loops.

## Credits

This project was **powered by Antigravity** (created at no cost).
