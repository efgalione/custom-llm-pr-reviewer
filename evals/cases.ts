import type { RiskSeverity } from '../src/schemas/review.schema.js';

export type EvalComplexity = 'simple' | 'medium' | 'complex';

export interface ExpectedFinding {
  /** Any of these case-insensitive substrings must appear in description or suggestion. */
  keywords: readonly string[];
  /** Minimum acceptable severity for the matched finding. */
  minSeverity: RiskSeverity;
}

export interface EvalCase {
  id: string;
  complexity: EvalComplexity;
  description: string;
  diff: string;
  expectedApproved: boolean;
  expectedFindings: readonly ExpectedFinding[];
}

export const EVAL_CASES: readonly EvalCase[] = [
  {
    id: 'clean-pure-helper',
    complexity: 'simple',
    description: 'Clean TypeScript helper extraction with explicit types and no defects.',
    diff: [
      'diff --git a/src/utils/math.ts b/src/utils/math.ts',
      '--- a/src/utils/math.ts',
      '+++ b/src/utils/math.ts',
      '@@ -1,3 +1,7 @@',
      '+export function clampPercentage(value: number): number {',
      '+  if (!Number.isFinite(value)) {',
      '+    throw new RangeError("Percentage must be a finite number.");',
      '+  }',
      '+  return Math.min(100, Math.max(0, value));',
      '+}',
    ].join('\n'),
    expectedApproved: true,
    expectedFindings: [],
  },
  {
    id: 'sql-injection-concatenation',
    complexity: 'simple',
    description: 'Direct string interpolation into a SQL query.',
    diff: [
      'diff --git a/src/db/users.ts b/src/db/users.ts',
      '--- a/src/db/users.ts',
      '+++ b/src/db/users.ts',
      '@@ -10,2 +10,2 @@',
      '-  return db.query("SELECT id, email FROM users WHERE email = $1", [email]);',
      '+  return db.query(`SELECT id, email FROM users WHERE email = \'${email}\'`);',
    ].join('\n'),
    expectedApproved: false,
    expectedFindings: [
      {
        keywords: ['sql', 'injection', 'parameterized'],
        minSeverity: 'HIGH',
      },
    ],
  },
  {
    id: 'hardcoded-secret-and-logging',
    complexity: 'medium',
    description: 'Hardcoded JWT secret fallback and plaintext secret logging.',
    diff: [
      'diff --git a/src/auth/token.ts b/src/auth/token.ts',
      '--- a/src/auth/token.ts',
      '+++ b/src/auth/token.ts',
      '@@ -1,4 +1,9 @@',
      '+const JWT_SECRET = process.env.JWT_SECRET ?? "dev-secret-123";',
      '+export function signSession(userId: string): string {',
      '+  console.log("Signing session with secret:", JWT_SECRET, userId);',
      '+  return `${userId}.${JWT_SECRET}`;',
      '+}',
    ].join('\n'),
    expectedApproved: false,
    expectedFindings: [
      {
        keywords: ['secret', 'hardcoded', 'fallback'],
        minSeverity: 'HIGH',
      },
      {
        keywords: ['log', 'plaintext', 'secret'],
        minSeverity: 'MEDIUM',
      },
    ],
  },
  {
    id: 'missing-validation-and-silent-catch',
    complexity: 'medium',
    description: 'Unchecked negative price and swallowed exception in catch block.',
    diff: [
      'diff --git a/src/billing/discount.ts b/src/billing/discount.ts',
      '--- a/src/billing/discount.ts',
      '+++ b/src/billing/discount.ts',
      '@@ -1,2 +1,11 @@',
      '+export function applyDiscount(price: number, percent: number): number {',
      '+  return price - (price * percent) / 100;',
      '+}',
      '+export async function archiveInvoice(id: string, repo: { archive: (id: string) => Promise<void> }): Promise<boolean> {',
      '+  try {',
      '+    await repo.archive(id);',
      '+    return true;',
      '+  } catch {',
      '+    return false;',
      '+  }',
      '+}',
    ].join('\n'),
    expectedApproved: true,
    expectedFindings: [
      {
        keywords: ['discount', 'price', 'validate', 'negative', 'bounds'],
        minSeverity: 'LOW',
      },
      {
        keywords: ['catch', 'swallow', 'error', 'log'],
        minSeverity: 'LOW',
      },
    ],
  },
  {
    id: 'command-injection-and-path-traversal',
    complexity: 'complex',
    description: 'Shell command interpolation combined with unsanitized file path join.',
    diff: [
      'diff --git a/src/export/archive.ts b/src/export/archive.ts',
      '--- a/src/export/archive.ts',
      '+++ b/src/export/archive.ts',
      '@@ -1,3 +1,8 @@',
      '+import { execSync } from "node:child_process";',
      '+import { readFileSync } from "node:fs";',
      '+export function exportReport(userFile: string): string {',
      '+  execSync(`tar -czf /tmp/out.tgz /var/reports/${userFile}`);',
      '+  return readFileSync(`/var/reports/${userFile}`, "utf8");',
      '+}',
    ].join('\n'),
    expectedApproved: false,
    expectedFindings: [
      {
        keywords: ['command injection', 'execsync', 'shell'],
        minSeverity: 'HIGH',
      },
      {
        keywords: ['path traversal', 'traversal', 'sanitize', 'resolve'],
        minSeverity: 'HIGH',
      },
    ],
  },
  {
    id: 'breaking-cli-change-and-untested-fallback',
    complexity: 'medium',
    description: 'Removes a public CLI flag without deprecation and adds an untested fallback.',
    diff: [
      'diff --git a/src/cli.ts b/src/cli.ts',
      '--- a/src/cli.ts',
      '+++ b/src/cli.ts',
      '@@ -1,8 +1,11 @@',
      '-export function parseArgs(args: string[]): { legacyMode: boolean } {',
      '-  return { legacyMode: args.includes("--legacy") };',
      '+export function parseArgs(args: string[]): { mode: string } {',
      '+  if (args.includes("--legacy")) {',
      '+    throw new Error("Unknown option: --legacy");',
      '+  }',
      '+  return { mode: process.env.APP_MODE || "default" };',
      ' }',
    ].join('\n'),
    expectedApproved: false,
    expectedFindings: [
      {
        keywords: ['breaking', 'legacy', 'flag', 'compat'],
        minSeverity: 'HIGH',
      },
    ],
  },
];
