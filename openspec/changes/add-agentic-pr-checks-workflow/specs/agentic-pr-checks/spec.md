# Spec Delta

## Purpose

Automates pull request quality and security verification (linting, coverage, tests, and security scans) and uses an AI agent to propose a non-auto-merged fix pull request targeting the analyzed PR branch when checks fail.

## ADDED Requirements

### Requirement: PR verification checks execution
The workflow SHALL execute lint, test, coverage, and security scan checks on pull request events.

#### Scenario: All checks pass on a pull request
- **WHEN** a pull request is opened or updated and lint, coverage, test, and security checks all succeed
- **THEN** the workflow completes with a passing status and does not create a remediation pull request

#### Scenario: One or more checks fail on a pull request
- **WHEN** a pull request is opened or updated and any of lint, coverage, test, or security checks fail
- **THEN** the workflow captures the failing check outputs and triggers the agentic remediation step

### Requirement: Agentic failure remediation and verification
When a verification check fails on a same-repository pull request, the remediation agent SHALL analyze the failure output, apply minimal fixes, and re-run verification checks before proposing changes.

#### Scenario: Remediation produces a valid fix
- **WHEN** the remediation agent generates file changes that resolve the failing checks upon re-verification
- **THEN** the workflow proceeds to commit the changes and open a remediation pull request

#### Scenario: Remediation cannot fix the failure
- **WHEN** the remediation agent fails to produce changes or re-verification still fails
- **THEN** the workflow does not open a broken remediation pull request and reports the failure in the workflow summary

### Requirement: Remediation pull request targeting without auto-merge
When remediation succeeds, the workflow SHALL create a new pull request whose base branch is the analyzed pull request's head branch and MUST NOT merge it automatically.

#### Scenario: Fix PR created against analyzed PR branch
- **WHEN** remediation changes are committed to a new branch for pull request `#42` with head branch `feat/example`
- **THEN** a new pull request is opened with base `feat/example`, referencing `#42`, and auto-merge is never enabled or executed

#### Scenario: Existing remediation PR already open
- **WHEN** a remediation branch or open remediation pull request for the same analyzed PR already exists
- **THEN** the workflow updates the existing remediation branch or skips duplicate PR creation cleanly

### Requirement: Loop and fork safety guardrails
The workflow MUST prevent infinite remediation loops and MUST skip agentic remediation on forked pull requests that lack write or secret access.

#### Scenario: Pull request opened by the remediation workflow
- **WHEN** a pull request originates from a remediation branch created by the agentic workflow
- **THEN** the workflow does not trigger recursive agentic remediation on that pull request

#### Scenario: Pull request originates from an external fork
- **WHEN** a pull request is opened from a forked repository without secret or write permissions
- **THEN** the workflow runs verification checks only and skips agentic remediation and PR creation

### Requirement: Secret and sensitive file protection
The remediation agent MUST NOT read, modify, or expose `.env` files, API keys, or repository secrets in generated patches or pull request descriptions.

#### Scenario: Remediation attempts to touch restricted files
- **WHEN** a proposed patch modifies `.env` or credential files
- **THEN** the workflow rejects the patch and aborts remediation PR creation
