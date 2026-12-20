# Proposal

## Why

A single generic Senior Code Reviewer prompt tends to approve clean-looking diffs too easily without probing for subtle edge cases, missing negative tests, or unmitigated breaking changes. Adopting a dual Staff Software Architect and Senior QA Engineer checklist forces the reviewer to systematically evaluate security, reliability/testing gaps, and contract compatibility on every diff.

## What Changes

- Update `REVIEWER_CONFIG.systemInstruction` in `src/config/reviewer.config.ts` from a single Senior Software Engineer persona to a **Staff Software Architect and Senior QA Engineer** multi-lens review checklist.
- Explicitly require evaluation across security & data safety, QA & edge-case/test reliability, and architecture & breaking-change contracts, flagging unmitigated breaking changes or untested error/fallback paths as at least `MEDIUM` (or `HIGH` when compatibility or reliability is broken).
- Preserve existing model (`gemini-2.5-flash`), decoding (`temperature: 0.1`, `application/json`), schema contract, and `CRITICAL`/`HIGH` approval gating.

## Capabilities

### New Capabilities
<!-- None -->

### Modified Capabilities
- `pr-diff-review`: Update `Versioned Reviewer Configuration` to require the Staff Architect + Senior QA multi-lens review checklist in `systemInstruction`.

## Impact

- `src/config/reviewer.config.ts`: `REVIEWER_CONFIG.systemInstruction`
- `openspec/specs/pr-diff-review/spec.md`: Delta spec for `Versioned Reviewer Configuration`
