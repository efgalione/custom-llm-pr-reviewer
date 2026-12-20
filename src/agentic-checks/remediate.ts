import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { Type, type Schema } from '@google/genai';
import { z } from 'zod';
import type { GeminiClientLike } from '../index.js';

export const FileEditSchema = z
  .object({
    path: z.string().trim().min(1, 'File path cannot be empty'),
    content: z.string(),
    reason: z.string().trim().min(1, 'Edit reason cannot be empty'),
  })
  .strict();

export const RemediationPlanSchema = z
  .object({
    summary: z.string().trim().min(1, 'Remediation summary cannot be empty'),
    edits: z.array(FileEditSchema),
  })
  .strict();

export type FileEdit = z.infer<typeof FileEditSchema>;
export type RemediationPlan = z.infer<typeof RemediationPlanSchema>;

export const remediationResponseSchema: Schema = {
  type: Type.OBJECT,
  required: ['summary', 'edits'],
  propertyOrdering: ['summary', 'edits'],
  properties: {
    summary: {
      type: Type.STRING,
      description: 'Concise summary of the root cause and fix applied.',
    },
    edits: {
      type: Type.ARRAY,
      description: 'Minimal file replacements needed to resolve the failing checks.',
      items: {
        type: Type.OBJECT,
        required: ['path', 'content', 'reason'],
        propertyOrdering: ['path', 'content', 'reason'],
        properties: {
          path: {
            type: Type.STRING,
            description: 'Repository-relative POSIX path to the file to update.',
          },
          content: {
            type: Type.STRING,
            description: 'Complete updated contents of the file.',
          },
          reason: {
            type: Type.STRING,
            description: 'Short explanation of why this edit fixes the failure.',
          },
        },
      },
    },
  },
};

export interface CheckFailure {
  check: string;
  command: string;
  output: string;
}

export interface CommandResult {
  ok: boolean;
  output: string;
}

export type CommandRunner = (command: string, cwd: string) => CommandResult;

export interface RemediationOptions {
  repoRoot: string;
  failures: CheckFailure[];
  verifyCommands: Array<{ check: string; command: string }>;
  client: GeminiClientLike;
  commandRunner: CommandRunner;
  contextFiles?: string[];
  model?: string;
}

export interface RemediationOutcome {
  fixed: boolean;
  summary: string;
  modifiedFiles: string[];
  failedChecks: CheckFailure[];
}

const DEFAULT_MODEL = 'gemini-2.5-flash';
const MAX_OUTPUT_CHARS = 12_000;

const BLOCKED_PREFIXES = ['.git/', '.github/workflows/', 'node_modules/', 'dist/'];

/**
 * Redacts common secret patterns before sending logs to an LLM or writing PR bodies.
 */
export function redactSensitiveText(input: string): string {
  return input
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(GEMINI_API_KEY\s*=\s*)[^\s]+/gi, '$1[REDACTED]')
    .replace(/(GITHUB_TOKEN\s*=\s*)[^\s]+/gi, '$1[REDACTED]')
    .replace(/\b(ghp_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED]');
}

/**
 * Validates that a proposed edit path stays inside `repoRoot` and never touches
 * `.env*`, `.git/`, `.github/workflows/`, `node_modules/`, or `dist/`.
 */
export function assertSafeRepoPath(repoRoot: string, rawPath: string): string {
  const normalizedInput = rawPath.replace(/\\/g, '/').trim();
  if (!normalizedInput || isAbsolute(normalizedInput)) {
    throw new Error(`Unsafe file path rejected (must be repo-relative): ${rawPath}`);
  }

  const rootResolved = resolve(repoRoot);
  const targetResolved = resolve(rootResolved, normalizedInput);
  const rel = relative(rootResolved, targetResolved).replace(/\\/g, '/');

  if (!rel || rel === '.' || rel.startsWith('../') || rel === '..') {
    throw new Error(`Unsafe file path escapes repository root: ${rawPath}`);
  }

  const fileName = basename(rel);
  if (fileName === '.env' || fileName.startsWith('.env.')) {
    throw new Error(`Unsafe file path targets environment/secret file: ${rawPath}`);
  }

  if (rel === '.git' || BLOCKED_PREFIXES.some((prefix) => rel.startsWith(prefix))) {
    throw new Error(`Unsafe file path targets restricted directory: ${rawPath}`);
  }

  return targetResolved;
}

/**
 * Builds the remediation prompt from sanitized check failures and optional file contents.
 */
export function buildRemediationPrompt(
  repoRoot: string,
  failures: CheckFailure[],
  contextFiles: string[] = [],
): string {
  const failureSections = failures
    .map((f) => {
      const sanitized = redactSensitiveText(f.output).slice(0, MAX_OUTPUT_CHARS);
      return `### Check: ${f.check} (\`${f.command}\`)\n\`\`\`\n${sanitized}\n\`\`\``;
    })
    .join('\n\n');

  const fileSections = contextFiles
    .map((relPath) => {
      const safePath = assertSafeRepoPath(repoRoot, relPath);
      const content = readFileSync(safePath, 'utf8');
      return `### File: ${relPath}\n\`\`\`\n${content}\n\`\`\``;
    })
    .join('\n\n');

  return [
    'You are a Senior Software Engineer fixing failing CI checks in a TypeScript/Node.js repository.',
    'Analyze the failing check outputs below and produce the minimal file edits needed to make all checks pass.',
    'Rules:',
    '- Return valid JSON matching the schema with repo-relative paths and complete updated file contents.',
    '- NEVER modify `.env*`, `.git/`, `.github/workflows/`, `node_modules/`, or `dist/`.',
    '- Keep edits minimal, preserve existing behavior and strict ESM TypeScript conventions (`.js` extensions on relative imports).',
    '- If the failure cannot be fixed safely via code/config edits, return an empty `edits` array and explain why in `summary`.',
    '',
    '## Failing Checks',
    failureSections,
    fileSections ? `\n## Repository Context Files\n${fileSections}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Parses and validates raw JSON returned by Gemini against `RemediationPlanSchema`.
 */
export function parseRemediationPlan(rawText: string): RemediationPlan {
  const trimmed = rawText.trim();
  const parsed: unknown = JSON.parse(trimmed);
  return RemediationPlanSchema.parse(parsed);
}

/**
 * Runs the agentic remediation loop: requests a fix plan from Gemini, validates all paths,
 * applies edits, and re-runs all verification commands.
 */
export async function runRemediation(options: RemediationOptions): Promise<RemediationOutcome> {
  const {
    repoRoot,
    failures,
    verifyCommands,
    client,
    commandRunner,
    contextFiles = [],
    model = DEFAULT_MODEL,
  } = options;

  if (failures.length === 0) {
    return {
      fixed: true,
      summary: 'No failing checks to remediate.',
      modifiedFiles: [],
      failedChecks: [],
    };
  }

  const prompt = buildRemediationPrompt(repoRoot, failures, contextFiles);
  const response = await client.models.generateContent({
    model,
    contents: prompt,
    config: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: remediationResponseSchema,
    },
  });

  const rawText = response.text ?? '';
  if (!rawText.trim()) {
    throw new Error('Gemini returned an empty remediation response.');
  }

  const plan = parseRemediationPlan(rawText);
  if (plan.edits.length === 0) {
    return {
      fixed: false,
      summary: plan.summary,
      modifiedFiles: [],
      failedChecks: failures,
    };
  }

  // Validate every path before writing any file (fail-closed).
  const resolvedEdits = plan.edits.map((edit) => ({
    edit,
    resolvedPath: assertSafeRepoPath(repoRoot, edit.path),
  }));

  for (const { edit, resolvedPath } of resolvedEdits) {
    mkdirSync(dirname(resolvedPath), { recursive: true });
    writeFileSync(resolvedPath, edit.content, 'utf8');
  }

  const modifiedFiles = resolvedEdits.map(({ edit }) => edit.path);
  const remainingFailures: CheckFailure[] = [];

  for (const check of verifyCommands) {
    const result = commandRunner(check.command, repoRoot);
    if (!result.ok) {
      remainingFailures.push({
        check: check.check,
        command: check.command,
        output: redactSensitiveText(result.output),
      });
    }
  }

  return {
    fixed: remainingFailures.length === 0,
    summary: plan.summary,
    modifiedFiles,
    failedChecks: remainingFailures,
  };
}
