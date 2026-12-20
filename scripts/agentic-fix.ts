#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  assertSafeRepoPath,
  redactSensitiveText,
  runRemediation,
  type CheckFailure,
  type CommandResult,
  type CommandRunner,
} from '../src/agentic-checks/remediate.js';
import { createGeminiClient } from '../src/index.js';

export const REMEDIATION_BRANCH_PREFIX = 'agentic-fix/pr-';

const BASE_CONTEXT_FILES = ['package.json', 'tsconfig.json', 'eslint.config.mjs'];
const MAX_CONTEXT_FILES = 15;
const FAILURE_PATH_PATTERN =
  /\b((?:src|tests|scripts|evals)\/[A-Za-z0-9_./-]+\.(?:ts|tsx|js|mjs|cjs|json))\b/g;

export const VERIFY_COMMANDS: Array<{ check: string; command: string }> = [
  { check: 'lint', command: 'npm run lint' },
  { check: 'coverage', command: 'npm run coverage' },
  { check: 'test', command: 'npm test' },
  { check: 'security', command: 'npm run security' },
];

export type ExecFileRunner = (bin: string, args: string[], cwd: string) => string;

export interface AgenticFixArgs {
  prNumber: number;
  baseBranch: string;
  logsDir?: string;
}

export interface PrCreationResult {
  branch: string;
  prCreated: boolean;
  prUpdated: boolean;
}

export function buildRemediationBranchName(prNumber: number): string {
  if (!Number.isInteger(prNumber) || prNumber <= 0) {
    throw new Error(`Invalid PR number: ${String(prNumber)}`);
  }
  return `${REMEDIATION_BRANCH_PREFIX}${prNumber}`;
}

export function parseAgenticFixArgs(argv: string[]): AgenticFixArgs {
  let prNumber: number | undefined;
  let baseBranch: string | undefined;
  let logsDir: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--pr' && next) {
      prNumber = Number(next);
      i += 1;
    } else if (arg === '--base' && next) {
      baseBranch = next.trim();
      i += 1;
    } else if (arg === '--logs-dir' && next) {
      logsDir = next.trim();
      i += 1;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg ?? ''}`);
    }
  }

  if (!prNumber || !Number.isInteger(prNumber) || prNumber <= 0) {
    throw new Error('Missing or invalid --pr <number> argument.');
  }
  if (!baseBranch) {
    throw new Error('Missing --base <pr-head-branch> argument.');
  }
  if (baseBranch.startsWith(REMEDIATION_BRANCH_PREFIX)) {
    throw new Error(`Refusing to target remediation branch: ${baseBranch}`);
  }

  return { prNumber, baseBranch, logsDir };
}

function defaultExecFileRunner(bin: string, args: string[], cwd: string): string {
  return execFileSync(bin, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function defaultCommandRunner(command: string, cwd: string): CommandResult {
  const parts = command.split(/\s+/).filter(Boolean);
  const bin = parts[0];
  const args = parts.slice(1);
  if (!bin) {
    return { ok: false, output: 'Empty command' };
  }

  try {
    const stdout = execFileSync(bin, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, output: stdout };
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    const output = [err.stdout ?? '', err.stderr ?? '', err.message ?? '']
      .filter(Boolean)
      .join('\n');
    return { ok: false, output };
  }
}

export function collectFailures(
  repoRoot: string,
  logsDir?: string,
  commandRunner: CommandRunner = defaultCommandRunner,
): CheckFailure[] {
  const failures: CheckFailure[] = [];

  if (logsDir) {
    for (const item of VERIFY_COMMANDS) {
      const logPath = resolve(logsDir, `${item.check}.log`);
      if (existsSync(logPath)) {
        const content = readFileSync(logPath, 'utf8').trim();
        if (content) {
          failures.push({
            check: item.check,
            command: item.command,
            output: content,
          });
        }
      }
    }
    if (failures.length > 0) {
      return failures;
    }
  }

  for (const item of VERIFY_COMMANDS) {
    const result = commandRunner(item.command, repoRoot);
    if (!result.ok) {
      failures.push({
        check: item.check,
        command: item.command,
        output: result.output,
      });
    }
  }

  return failures;
}

function getChangedFiles(repoRoot: string, execFile: ExecFileRunner): string[] {
  for (const range of ['origin/main...HEAD', 'HEAD~1..HEAD']) {
    try {
      const output = execFile('git', ['diff', '--name-only', range], repoRoot);
      const files = output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (files.length > 0) {
        return files;
      }
    } catch {
      // Ignore missing base ref or shallow history and try next fallback.
    }
  }
  return [];
}

/**
 * Collects safe, existing repository files relevant to the failing checks
 * (base configs, PR-changed files, and paths referenced in failure logs).
 */
export function collectContextFiles(
  repoRoot: string,
  failures: CheckFailure[],
  execFile: ExecFileRunner = defaultExecFileRunner,
): string[] {
  const seen = new Set<string>();
  const selected: string[] = [];

  const tryAdd = (rawPath: string): void => {
    const normalized = rawPath.replace(/\\/g, '/').replace(/^\.\//, '').trim();
    if (!normalized || seen.has(normalized) || selected.length >= MAX_CONTEXT_FILES) {
      return;
    }

    try {
      const safePath = assertSafeRepoPath(repoRoot, normalized);
      if (!existsSync(safePath) || !statSync(safePath).isFile()) {
        return;
      }
      seen.add(normalized);
      selected.push(normalized);
    } catch {
      // Skip unsafe or restricted paths.
    }
  };

  for (const file of BASE_CONTEXT_FILES) {
    tryAdd(file);
  }

  for (const file of getChangedFiles(repoRoot, execFile)) {
    tryAdd(file);
  }

  for (const failure of failures) {
    for (const match of failure.output.matchAll(FAILURE_PATH_PATTERN)) {
      if (match[1]) {
        tryAdd(match[1]);
      }
    }
  }

  return selected;
}

/**
 * Commits remediation changes on `agentic-fix/pr-<number>`, pushes the branch,
 * and opens a pull request targeting `baseBranch` (`--base`) without auto-merge.
 */
export function createOrUpdateRemediationPr(options: {
  repoRoot: string;
  prNumber: number;
  baseBranch: string;
  summary: string;
  modifiedFiles: string[];
  execFile?: ExecFileRunner;
}): PrCreationResult {
  const {
    repoRoot,
    prNumber,
    baseBranch,
    summary,
    modifiedFiles,
    execFile = defaultExecFileRunner,
  } = options;

  if (modifiedFiles.length === 0) {
    throw new Error('Cannot open a remediation PR without modified files.');
  }

  const branch = buildRemediationBranchName(prNumber);
  execFile('git', ['checkout', '-B', branch], repoRoot);
  execFile('git', ['add', '--', ...modifiedFiles], repoRoot);
  execFile(
    'git',
    ['commit', '-m', `fix(ci): remediate failing checks for PR #${prNumber}`],
    repoRoot,
  );
  execFile('git', ['push', '--force-with-lease', 'origin', branch], repoRoot);

  const existingCountRaw = execFile(
    'gh',
    [
      'pr',
      'list',
      '--head',
      branch,
      '--base',
      baseBranch,
      '--state',
      'open',
      '--json',
      'number',
      '--jq',
      'length',
    ],
    repoRoot,
  ).trim();

  const existingCount = Number(existingCountRaw || '0');
  if (existingCount > 0) {
    return { branch, prCreated: false, prUpdated: true };
  }

  const sanitizedSummary = redactSensitiveText(summary);
  const body = [
    `Automated remediation for failing checks on PR #${prNumber}.`,
    '',
    '### Summary',
    sanitizedSummary,
    '',
    '### Modified Files',
    ...modifiedFiles.map((file) => `- \`${file}\``),
    '',
    '> **Note:** This PR was generated by the agentic PR checks workflow and is **never auto-merged**. Please review before merging.',
  ].join('\n');

  execFile(
    'gh',
    [
      'pr',
      'create',
      '--base',
      baseBranch,
      '--head',
      branch,
      '--title',
      `fix(ci): remediate checks for PR #${prNumber}`,
      '--body',
      body,
    ],
    repoRoot,
  );

  return { branch, prCreated: true, prUpdated: false };
}

async function main(): Promise<void> {
  dotenv.config({ quiet: true });
  const args = parseAgenticFixArgs(process.argv.slice(2));
  const repoRoot = process.cwd();

  const failures = collectFailures(repoRoot, args.logsDir);
  if (failures.length === 0) {
    process.stderr.write('[agentic-fix] No failing checks detected.\n');
    process.stdout.write(`${JSON.stringify({ fixed: true, prCreated: false }, null, 2)}\n`);
    return;
  }

  const client = createGeminiClient(process.env.GEMINI_API_KEY ?? '');
  const contextFiles = collectContextFiles(repoRoot, failures);

  const outcome = await runRemediation({
    repoRoot,
    failures,
    verifyCommands: VERIFY_COMMANDS,
    client,
    commandRunner: defaultCommandRunner,
    contextFiles,
  });

  if (!outcome.fixed || outcome.modifiedFiles.length === 0) {
    process.stderr.write(
      `[agentic-fix] Remediation could not resolve all checks: ${outcome.summary}\n`,
    );
    process.stdout.write(`${JSON.stringify({ fixed: false, outcome }, null, 2)}\n`);
    process.exitCode = 1;
    return;
  }

  const prResult = createOrUpdateRemediationPr({
    repoRoot,
    prNumber: args.prNumber,
    baseBranch: args.baseBranch,
    summary: outcome.summary,
    modifiedFiles: outcome.modifiedFiles,
  });

  process.stderr.write(
    `[agentic-fix] Remediation PR ${prResult.prCreated ? 'created' : 'updated'} on branch ${prResult.branch} targeting ${args.baseBranch}.\n`,
  );
  process.stdout.write(`${JSON.stringify({ fixed: true, ...prResult, outcome }, null, 2)}\n`);
}

const isEntrypoint =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[agentic-fix] Error: ${redactSensitiveText(message)}\n`);
    process.exitCode = 1;
  });
}
