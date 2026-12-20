#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import { REVIEWER_CONFIG } from './config/reviewer.config.js';
import {
  parseAndValidateReview,
  reviewResponseSchema,
  type ReviewResult,
} from './schemas/review.schema.js';

export type GeminiClientLike = Pick<GoogleGenAI, 'models'>;

export type GitRunner = (args: string[]) => string;

export interface LoadedDiff {
  source: string;
  content: string;
}

export interface LoadDiffOptions {
  unpushed?: boolean;
  includeLockfiles?: boolean;
  gitRunner?: GitRunner;
}

export interface ParsedCliArgs {
  help: boolean;
  unpushed: boolean;
  includeLockfiles: boolean;
  diffFilePath?: string;
}

export interface ReviewMetrics {
  durationMs: number;
  diffChars: number;
  estimatedInputTokens: number;
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}

export interface ReviewDiffOptions {
  maxDiffChars?: number;
  onMetrics?: (metrics: ReviewMetrics) => void;
}

const MAX_GIT_BUFFER_BYTES = 10 * 1024 * 1024; // 10 MB
export const DEFAULT_MAX_DIFF_CHARS = 120_000;
export const LARGE_DIFF_WARN_CHARS = 48_000;
export const LOCKFILE_NAMES = [
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'npm-shrinkwrap.json',
] as const;
export const LOCKFILE_EXCLUDE_PATHSPECS = LOCKFILE_NAMES.map(
  (name) => `:(exclude,glob)**/${name}`,
);

function isGitNoIndexDiffWithChanges(
  args: string[],
  error: unknown,
): error is { status: number; stdout: string } {
  return (
    args.includes('--no-index') &&
    error !== null &&
    typeof error === 'object' &&
    'status' in error &&
    error.status === 1 &&
    'stdout' in error &&
    typeof error.stdout === 'string'
  );
}

function defaultGitRunner(args: string[]): string {
  try {
    return execFileSync('git', args, {
      encoding: 'utf8',
      maxBuffer: MAX_GIT_BUFFER_BYTES,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    if (isGitNoIndexDiffWithChanges(args, error)) {
      return error.stdout;
    }
    throw error;
  }
}

function isBinaryDiffOutput(diffOutput: string): boolean {
  return /^Binary files .+ differ$/m.test(diffOutput) || /^GIT binary patch$/m.test(diffOutput);
}

function runUntrackedFileDiff(gitRunner: GitRunner, filePath: string): string {
  const args = ['diff', '--no-index', '--', '/dev/null', filePath];
  let rawDiff: string;

  try {
    rawDiff = gitRunner(args);
  } catch (error) {
    if (isGitNoIndexDiffWithChanges(args, error)) {
      rawDiff = error.stdout;
    } else {
      throw error;
    }
  }

  const trimmed = rawDiff.trim();
  if (!trimmed || isBinaryDiffOutput(trimmed)) {
    return '';
  }

  return trimmed;
}

function appendLockfileExclusions(args: string[], includeLockfiles: boolean): string[] {
  if (includeLockfiles) {
    return args;
  }
  return [...args, '--', ...LOCKFILE_EXCLUDE_PATHSPECS];
}

function collectWorkingTreeDiff(gitRunner: GitRunner, includeLockfiles: boolean): string {
  const sections: string[] = [];

  const unstaged = gitRunner(appendLockfileExclusions(['diff'], includeLockfiles)).trim();
  if (unstaged) {
    sections.push(unstaged);
  }

  const staged = gitRunner(appendLockfileExclusions(['diff', '--cached'], includeLockfiles)).trim();
  if (staged) {
    sections.push(staged);
  }

  const untrackedRaw = gitRunner(
    appendLockfileExclusions(['ls-files', '--others', '--exclude-standard'], includeLockfiles),
  );
  const untrackedFiles = untrackedRaw
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);

  for (const filePath of untrackedFiles) {
    const fileDiff = runUntrackedFileDiff(gitRunner, filePath);
    if (fileDiff) {
      sections.push(fileDiff);
    }
  }

  return sections.join('\n\n');
}

function tryResolveGitRef(gitRunner: GitRunner, args: string[]): string | null {
  try {
    const ref = gitRunner(args).trim();
    return ref.length > 0 ? ref : null;
  } catch {
    return null;
  }
}

export function resolveUnpushedBaseRef(gitRunner: GitRunner = defaultGitRunner): string {
  const upstream = tryResolveGitRef(gitRunner, [
    'rev-parse',
    '--abbrev-ref',
    '--symbolic-full-name',
    '@{u}',
  ]);
  if (upstream) {
    return upstream;
  }

  const originHead = tryResolveGitRef(gitRunner, [
    'symbolic-ref',
    '--short',
    'refs/remotes/origin/HEAD',
  ]);
  if (originHead) {
    return originHead;
  }

  for (const candidate of ['origin/main', 'origin/master']) {
    const verified = tryResolveGitRef(gitRunner, ['rev-parse', '--verify', '--quiet', candidate]);
    if (verified) {
      return candidate;
    }
  }

  throw new Error(
    'Could not determine an upstream or remote base branch (tried @{u}, origin/HEAD, origin/main, origin/master). Configure an upstream branch or pass a diff file path.',
  );
}

export function parseCliArgs(args: string[]): ParsedCliArgs {
  let help = false;
  let unpushed = false;
  let includeLockfiles = false;
  let diffFilePath: string | undefined;

  for (const arg of args) {
    if (arg === '-h' || arg === '--help') {
      help = true;
    } else if (arg === '--unpushed') {
      unpushed = true;
    } else if (arg === '--include-lockfiles') {
      includeLockfiles = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}. Run with --help to see supported options.`);
    } else if (diffFilePath === undefined) {
      diffFilePath = arg;
    } else {
      throw new Error(`Unexpected extra argument: ${arg}. Pass at most one diff file path.`);
    }
  }

  if (unpushed && diffFilePath !== undefined) {
    throw new Error('Cannot combine --unpushed with a diff file path.');
  }

  if (includeLockfiles && diffFilePath !== undefined) {
    throw new Error('Cannot combine --include-lockfiles with a diff file path.');
  }

  return { help, unpushed, includeLockfiles, diffFilePath };
}

export function loadDiffInput(diffFilePath?: string, options: LoadDiffOptions = {}): LoadedDiff {
  const { unpushed = false, includeLockfiles = false, gitRunner = defaultGitRunner } = options;

  if (unpushed && diffFilePath) {
    throw new Error('Cannot combine --unpushed with a diff file path.');
  }

  if (includeLockfiles && diffFilePath) {
    throw new Error('Cannot combine --include-lockfiles with a diff file path.');
  }

  if (diffFilePath) {
    const resolvedPath = resolve(diffFilePath);
    if (!existsSync(resolvedPath)) {
      throw new Error(`Diff file not found: ${resolvedPath}`);
    }

    const content = readFileSync(resolvedPath, 'utf8').trim();
    if (!content) {
      throw new Error(`Diff file is empty: ${resolvedPath}`);
    }

    return { source: diffFilePath, content };
  }

  const lockfileNote = includeLockfiles
    ? ''
    : ' (lockfiles are excluded by default; re-run with `--include-lockfiles` to include them)';

  if (unpushed) {
    const baseArgs = ['diff', `${resolveUnpushedBaseRef(gitRunner)}...HEAD`];
    const gitArgs = appendLockfileExclusions(baseArgs, includeLockfiles);
    const source = `git ${baseArgs.join(' ')}`;

    let content: string;
    try {
      content = gitRunner(gitArgs).trim();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Failed to read '${source}'. Ensure you are inside a git repository or pass a diff file path. Details: ${message}`,
      );
    }

    if (!content) {
      throw new Error(`No committed, unpushed changes found from \`${source}\`${lockfileNote}.`);
    }

    return { source, content };
  }

  const source = 'git diff';
  let content: string;
  try {
    content = collectWorkingTreeDiff(gitRunner, includeLockfiles);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to read '${source}'. Ensure you are inside a git repository or pass a diff file path. Details: ${message}`,
    );
  }

  if (!content) {
    throw new Error(
      `No unstaged, staged, or untracked changes found from \`git diff\`${lockfileNote}. Modify or add files, use \`--unpushed\` for committed changes, or pass a diff file (e.g. \`npm run review -- samples/sample.diff\`).`,
    );
  }

  return { source, content };
}

export function buildReviewPrompt(diff: string): string {
  return [
    'Review the following git diff according to your instructions and return only the structured JSON object.',
    '',
    '```diff',
    diff,
    '```',
  ].join('\n');
}

export function createGeminiClient(apiKey: string): GoogleGenAI {
  if (!apiKey || apiKey.trim().length === 0) {
    throw new Error(
      'GEMINI_API_KEY is missing. Copy .env.example to .env and set your Gemini API key.',
    );
  }

  return new GoogleGenAI({ apiKey: apiKey.trim() });
}

export function estimateTokenCount(text: string): number {
  return Math.ceil(text.length / 4);
}

export function resolveMaxDiffChars(envValue: string | undefined = process.env.PR_REVIEWER_MAX_DIFF_CHARS): number {
  if (!envValue || envValue.trim().length === 0) {
    return DEFAULT_MAX_DIFF_CHARS;
  }

  const parsed = Number(envValue);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(
      `Invalid PR_REVIEWER_MAX_DIFF_CHARS value "${envValue}". Expected a positive integer.`,
    );
  }

  return parsed;
}

export async function reviewDiff(
  diff: string,
  client: GeminiClientLike,
  options: ReviewDiffOptions = {},
): Promise<ReviewResult> {
  if (!diff || diff.trim().length === 0) {
    throw new Error('Cannot review an empty diff.');
  }

  const maxDiffChars = options.maxDiffChars ?? resolveMaxDiffChars();
  const estimatedInputTokens = estimateTokenCount(diff);

  if (diff.length > maxDiffChars) {
    throw new Error(
      `Diff size (${diff.length} chars, ~${estimatedInputTokens} tokens) exceeds limit of ${maxDiffChars} chars. Split the diff or set PR_REVIEWER_MAX_DIFF_CHARS to override.`,
    );
  }

  const startedAt = Date.now();
  const response = await client.models.generateContent({
    model: REVIEWER_CONFIG.model,
    contents: buildReviewPrompt(diff),
    config: {
      systemInstruction: REVIEWER_CONFIG.systemInstruction,
      temperature: REVIEWER_CONFIG.temperature,
      responseMimeType: REVIEWER_CONFIG.responseMimeType,
      responseSchema: reviewResponseSchema,
    },
  });
  const durationMs = Date.now() - startedAt;

  const usage = (
    response as {
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    }
  ).usageMetadata;

  options.onMetrics?.({
    durationMs,
    diffChars: diff.length,
    estimatedInputTokens,
    promptTokenCount: usage?.promptTokenCount,
    candidatesTokenCount: usage?.candidatesTokenCount,
    totalTokenCount: usage?.totalTokenCount,
  });

  return parseAndValidateReview(response.text);
}

function printHelp(): void {
  console.log(
    [
      'custom-llm-pr-reviewer - Automated PR diff reviewer powered by Gemini',
      '',
      'Usage:',
      '  npm run review -- [path/to/file.diff]',
      '  npm run review                         (reads unstaged, staged, and untracked changes)',
      '  npm run review -- --unpushed           (reviews committed, unpushed changes)',
      '  npm run review -- --include-lockfiles  (includes lockfiles in git diff)',
      '',
      'Options:',
      '  --unpushed           Diff committed changes not yet pushed to upstream (fallback: origin base)',
      '  --include-lockfiles  Include lockfiles (package-lock.json, yarn.lock, pnpm-lock.yaml, npm-shrinkwrap.json)',
      '  -h, --help           Show this help message',
      '',
      'Environment:',
      '  GEMINI_API_KEY   Required API key from Google AI Studio',
    ].join('\n'),
  );
}

export async function main(args: string[] = process.argv.slice(2)): Promise<void> {
  dotenv.config();

  const parsed = parseCliArgs(args);

  if (parsed.help) {
    printHelp();
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY ?? '';

  const diff = loadDiffInput(parsed.diffFilePath, {
    unpushed: parsed.unpushed,
    includeLockfiles: parsed.includeLockfiles,
  });
  const client = createGeminiClient(apiKey);

  const maxDiffChars = resolveMaxDiffChars();
  const estimatedTokens = estimateTokenCount(diff.content);

  console.error(
    `[pr-reviewer] Reviewing "${diff.source}" (${diff.content.length} chars, ~${estimatedTokens} tokens) using ${REVIEWER_CONFIG.model} (temperature=${REVIEWER_CONFIG.temperature})...`,
  );

  if (diff.content.length > LARGE_DIFF_WARN_CHARS) {
    console.error(
      `[pr-reviewer] Warning: Large diff (${diff.content.length} chars > ${LARGE_DIFF_WARN_CHARS}) may degrade review recall; consider reviewing smaller slices.`,
    );
  }

  const review = await reviewDiff(diff.content, client, {
    maxDiffChars,
    onMetrics: (metrics) => {
      const tokenSummary =
        metrics.totalTokenCount !== undefined
          ? `prompt=${metrics.promptTokenCount ?? '?'}, output=${metrics.candidatesTokenCount ?? '?'}, total=${metrics.totalTokenCount}`
          : `estimated_input=~${metrics.estimatedInputTokens}`;
      console.error(`[pr-reviewer] Completed in ${metrics.durationMs}ms (${tokenSummary}).`);
    },
  });
  console.log(JSON.stringify(review, null, 2));
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

function redactSecrets(text: string): string {
  return text.replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
}

export function formatErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return redactSecrets(String(error));
  }

  const parts = [redactSecrets(error.message)];
  const cause = (error as { cause?: unknown }).cause;

  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    const causeText =
      typeof code === 'string' && code.length > 0
        ? `${code}: ${cause.message}`
        : cause.message;
    parts.push(`(cause: ${redactSecrets(causeText)})`);
  } else if (typeof cause === 'string' && cause.trim().length > 0) {
    parts.push(`(cause: ${redactSecrets(cause)})`);
  }

  return parts.join(' ');
}

if (isDirectExecution) {
  main().catch((error: unknown) => {
    console.error(`[pr-reviewer] Error: ${formatErrorMessage(error)}`);
    process.exitCode = 1;
  });
}
