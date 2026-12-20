# Spec Delta

## MODIFIED Requirements

### Requirement: Versioned Reviewer Configuration
The system SHALL send every review request using a versioned configuration pinning model `gemini-2.5-flash`, `temperature` `0.1`, JSON output MIME type, and a Staff Software Architect and Senior QA Engineer system instruction evaluating security, edge-case/test reliability, and architectural/contract breaking changes.

#### Scenario: Model invocation uses versioned settings
- **WHEN** a non-empty diff is submitted for review
- **THEN** the model request includes the configured model name, temperature `0.1`, `application/json` MIME type, the Architect and Senior QA checklist system instruction, and structured output schema

#### Scenario: Breaking changes and untested fallback paths are flagged
- **WHEN** a diff introduces an unmitigated breaking change or an untested error or fallback path
- **THEN** the system instruction directs the reviewer to report the finding at `MEDIUM` severity or higher (`HIGH` when compatibility or reliability is broken)
