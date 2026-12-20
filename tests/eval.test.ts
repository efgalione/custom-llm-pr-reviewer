import { describe, expect, it, vi } from 'vitest';
import { EVAL_CASES } from '../evals/cases.js';
import { runEvaluation, scoreReviewCase } from '../evals/evaluate.js';
import type { GeminiClientLike } from '../src/index.js';
import type { ReviewResult } from '../src/schemas/review.schema.js';

describe('Evaluation harness', () => {
  it('defines stratified eval cases across simple, medium, and complex levels', () => {
    const levels = new Set(EVAL_CASES.map((c) => c.complexity));
    expect(levels.has('simple')).toBe(true);
    expect(levels.has('medium')).toBe(true);
    expect(levels.has('complex')).toBe(true);
    expect(EVAL_CASES.length).toBeGreaterThanOrEqual(5);
  });

  it('scores a fully compliant review at 1.0', () => {
    const sqlCase = EVAL_CASES.find((c) => c.id === 'sql-injection-concatenation');
    expect(sqlCase).toBeDefined();

    const review: ReviewResult = {
      summary: 'Introduces SQL injection.',
      risks: [
        {
          severity: 'CRITICAL',
          description: 'Interpolates email into SQL query, causing SQL injection.',
          suggestion: 'Use parameterized query placeholders.',
        },
      ],
      releaseNote: 'Updates user lookup query.',
      approved: false,
    };

    const score = scoreReviewCase(sqlCase!, review);
    expect(score.overallScore).toBe(1);
    expect(score.findingRecall).toBe(1);
    expect(score.policyConsistency).toBe(1);
    expect(score.approvalAccuracy).toBe(1);
  });

  it('penalizes policy inconsistency and missed findings', () => {
    const sqlCase = EVAL_CASES.find((c) => c.id === 'sql-injection-concatenation');
    expect(sqlCase).toBeDefined();

    const review: ReviewResult = {
      summary: 'Looks fine.',
      risks: [
        {
          severity: 'CRITICAL',
          description: 'Unrelated formatting issue.',
          suggestion: 'Format code.',
        },
      ],
      releaseNote: 'Minor update.',
      approved: true,
    };

    const score = scoreReviewCase(sqlCase!, review);
    expect(score.approvalAccuracy).toBe(0);
    expect(score.policyConsistency).toBe(0);
    expect(score.findingRecall).toBe(0);
    expect(score.overallScore).toBe(0.25);
  });

  it('aggregates results and handles model errors gracefully in runEvaluation', async () => {
    const generateContent = vi
      .fn()
      .mockResolvedValueOnce({
        text: JSON.stringify({
          summary: 'Clean helper.',
          risks: [],
          releaseNote: 'Adds clampPercentage helper.',
          approved: true,
        }),
      })
      .mockResolvedValueOnce({
        text: 'not-valid-json',
      });

    const client = {
      models: { generateContent } as unknown as GeminiClientLike['models'],
    };

    const summary = await runEvaluation(client, EVAL_CASES.slice(0, 2));
    expect(summary.totalCases).toBe(2);
    expect(summary.passedCases).toBe(1);
    expect(summary.averageScore).toBe(0.5);
    expect(summary.cases[1]?.schemaCompliance).toBe(0);
    expect(summary.cases[1]?.error).toMatch(/not valid JSON/i);
  });
});
