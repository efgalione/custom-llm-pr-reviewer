# review-output-schema Specification

## Purpose

Defines the strict structured output contract and runtime validation rules shared between Gemini decoding, standard JSON Schema consumers, and TypeScript callers.

## Requirements

### Requirement: Synchronized Structured Output Schema
The system SHALL maintain synchronized schema definitions across runtime validation, JSON Schema Draft-07, and the Gemini `responseSchema` containing `summary`, `risks`, `releaseNote`, and `approved`.

#### Scenario: Schema keys match across representations
- **WHEN** the review schema definitions are inspected
- **THEN** all three representations declare the exact same required top-level keys (`summary`, `risks`, `releaseNote`, `approved`) and the same severity enum (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`)

### Requirement: Strict Runtime Validation
The system SHALL parse raw model output as JSON and strictly validate it against the review schema, rejecting empty responses, malformed JSON, missing fields, wrong types, invalid severities, and unexpected extra keys.

#### Scenario: Valid review payload accepted
- **WHEN** the raw response is valid JSON containing non-empty `summary` and `releaseNote`, boolean `approved`, and a `risks` array of items with valid `severity`, `description`, and `suggestion`
- **THEN** validation succeeds and returns the typed review object

#### Scenario: Empty or non-JSON response rejected
- **WHEN** the raw response is undefined, blank, or wrapped in non-JSON prose such as Markdown code fences
- **THEN** validation throws a descriptive error indicating an empty or invalid JSON response

#### Scenario: Schema violations rejected
- **WHEN** the parsed JSON contains an unknown severity value, missing required field, wrong field type, or extra unexpected property
- **THEN** validation throws a descriptive schema validation error listing the failing paths

### Requirement: Mockable Verification Without API Key
The review pipeline SHALL allow automated unit tests to replace the Gemini client dependency so parsing, configuration forwarding, and validation can be verified offline without an API key.

#### Scenario: Unit tests run offline
- **WHEN** the test suite executes with a mocked `generateContent` response
- **THEN** all schema, validation, error-handling, and request-configuration assertions pass without network access or `GEMINI_API_KEY`
