# Design

## Context

`REVIEWER_CONFIG` in `src/config/reviewer.config.ts` controls the model, temperature, MIME type, and `systemInstruction` sent to `@google/genai`. See `proposal.md` for motivation.

## Goals / Non-Goals

**Goals:**
- Structure `systemInstruction` around explicit review dimensions (Security & Data Safety, QA & Edge-Case Reliability, Architecture & Contracts) so the model does not skip contract or test-gap analysis.
- Keep `REVIEWER_CONFIG` backward-compatible with `ReviewSchema`, `reviewResponseSchema`, and all existing unit tests.

**Non-Goals:**
- Changing the Gemini model (`gemini-2.5-flash`), `temperature` (`0.1`), or JSON output schema fields.
- Changing `approved` gating semantics (`false` on `CRITICAL` or `HIGH`, `true` otherwise).

## Decisions

- **Checklist-driven dual persona over a simple title swap**:
  - *Decision*: Combine Staff Software Architect and Senior QA Engineer responsibilities into numbered checklist items with explicit severity guidance for breaking changes and missing negative/boundary test coverage.
  - *Alternative considered*: Only changing the persona title or lowering `approved` threshold to block on `MEDIUM`. Rejected because `MEDIUM` items are intended for non-blocking maintainability/edge-case improvements, whereas explicit checklist rules improve recall without turning every minor smell into a merge blocker.

## Risks / Trade-offs

- **Slightly higher prompt token usage** -> The expanded checklist adds a small fixed system-instruction overhead per request, negligible relative to diff size and `gemini-2.5-flash` context limits.
