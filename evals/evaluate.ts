import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import dotenv from 'dotenv';
import { createGeminiClient, formatErrorMessage, reviewDiff, type GeminiClientLike } from '../src/index.js';
import type { ReviewResult, RiskSeverity } from '../src/schemas/review.schema.js';
import { EVAL_CASES, type EvalCase, type EvalComplexity } from './cases.js';

const SEVERITY_RANK: Record<RiskSeverity, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

export interface CaseScore {
  id: string;
  complexity: EvalComplexity;
  schemaCompliance: number;
  approvalAccuracy: number;
  policyConsistency: number;
  findingRecall: number;
  overallScore: number;
  error?: string;
}

export interface EvalSummary {
  totalCases: number;
  passedCases: number;
  averageScore: number;
  byComplexity: Record<EvalComplexity, { count: number; averageScore: number }>;
  cases: CaseScore[];
}

const PASSING_THRESHOLD = 0.7;

export function scoreReviewCase(evalCase: EvalCase, review: ReviewResult): CaseScore {
  const schemaCompliance = 1;
  const approvalAccuracy = review.approved === evalCase.expectedApproved ? 1 : 0;

  const hasHighOrCritical = review.risks.some(
    (risk) => risk.severity === 'HIGH' || risk.severity === 'CRITICAL',
  );
  const policyConsistency = review.approved === !hasHighOrCritical ? 1 : 0;

  let findingRecall = 1;
  if (evalCase.expectedFindings.length > 0) {
    let matched = 0;
    for (const expected of evalCase.expectedFindings) {
      const found = review.risks.some((risk) => {
        if (SEVERITY_RANK[risk.severity] < SEVERITY_RANK[expected.minSeverity]) {
          return false;
        }
        const haystack = `${risk.description} ${risk.suggestion}`.toLowerCase();
        return expected.keywords.some((kw) => haystack.includes(kw.toLowerCase()));
      });
      if (found) {
        matched += 1;
      }
    }
    findingRecall = matched / evalCase.expectedFindings.length;
  } else if (hasHighOrCritical) {
    findingRecall = 0;
  }

  const overallScore = Number(
    (
      schemaCompliance * 0.25 +
      approvalAccuracy * 0.25 +
      policyConsistency * 0.2 +
      findingRecall * 0.3
    ).toFixed(4),
  );

  return {
    id: evalCase.id,
    complexity: evalCase.complexity,
    schemaCompliance,
    approvalAccuracy,
    policyConsistency,
    findingRecall,
    overallScore,
  };
}

export async function runEvaluation(
  client: GeminiClientLike,
  cases: readonly EvalCase[] = EVAL_CASES,
): Promise<EvalSummary> {
  const results: CaseScore[] = [];

  for (const evalCase of cases) {
    try {
      const review = await reviewDiff(evalCase.diff, client);
      results.push(scoreReviewCase(evalCase, review));
    } catch (error) {
      results.push({
        id: evalCase.id,
        complexity: evalCase.complexity,
        schemaCompliance: 0,
        approvalAccuracy: 0,
        policyConsistency: 0,
        findingRecall: 0,
        overallScore: 0,
        error: formatErrorMessage(error),
      });
    }
  }

  const byComplexity: Record<EvalComplexity, { count: number; averageScore: number }> = {
    simple: { count: 0, averageScore: 0 },
    medium: { count: 0, averageScore: 0 },
    complex: { count: 0, averageScore: 0 },
  };

  for (const level of ['simple', 'medium', 'complex'] as const) {
    const subset = results.filter((r) => r.complexity === level);
    const sum = subset.reduce((acc, r) => acc + r.overallScore, 0);
    byComplexity[level] = {
      count: subset.length,
      averageScore: subset.length > 0 ? Number((sum / subset.length).toFixed(4)) : 0,
    };
  }

  const totalScore = results.reduce((acc, r) => acc + r.overallScore, 0);
  const averageScore =
    results.length > 0 ? Number((totalScore / results.length).toFixed(4)) : 0;
  const passedCases = results.filter((r) => r.overallScore >= PASSING_THRESHOLD).length;

  return {
    totalCases: results.length,
    passedCases,
    averageScore,
    byComplexity,
    cases: results,
  };
}

async function main(): Promise<void> {
  dotenv.config();
  const apiKey = process.env.GEMINI_API_KEY ?? '';
  const client = createGeminiClient(apiKey);

  console.error(`[pr-reviewer:eval] Running ${EVAL_CASES.length} evaluation cases...`);
  const summary = await runEvaluation(client, EVAL_CASES);
  console.log(JSON.stringify(summary, null, 2));

  if (summary.averageScore < PASSING_THRESHOLD) {
    process.exitCode = 1;
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main().catch((error: unknown) => {
    console.error(`[pr-reviewer:eval] Error: ${formatErrorMessage(error)}`);
    process.exitCode = 1;
  });
}
