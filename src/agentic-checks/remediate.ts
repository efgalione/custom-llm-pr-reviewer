import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { Type, type Schema } from '@google/genai';
import { z } from 'zod';
import type { GeminiClientLike } from '../index.js';

export const ReplacementHunkSchema = z
  .object({
    search: z.string().min(1, 'Search snippet cannot be empty'),
    replace: z.string(),
  })
  .strict();

export const FileEditSchema = z
  .object({
    path: z.string().trim().min(1, 'File path cannot be empty'),
    content: z.string().optional(),
    replacements: z.array(ReplacementHunkSchema).min(1).optional(),
    reason: z.string().trim().min(1, 'Edit reason cannot be empty'),
  })
  .strict()
  .refine((edit) => edit.content !== undefined || (edit.replacements?.length ?? 0) > 0, {
    message: 'Each edit must provide either content or replacements.',
  });

export const RemediationPlanSchema = z
  .object({
    summary: z.string().trim().min(1, 'Remediation summary cannot be empty'),
    edits: z.array(FileEditSchema),
  })
  .strict();

export type ReplacementHunk = z.infer<typeof ReplacementHunkSchema>;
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
      description: 'Minimal file edits needed to resolve the failing checks.',
      items: {
        type: Type.OBJECT,
        required: ['path', 'reason'],
        propertyOrdering: ['path', 'replacements', 'content', 'reason'],
        properties: {
          path: {
            type: Type.STRING,
            description: 'Repository-relative POSIX path to the file to update.',
          },
          replacements: {
            type: Type.ARRAY,
            description:
              'Preferred for existing files: exact search-and-replace snippets to apply in order.',
            items: {
              type: Type.OBJECT,
              required: ['search', 'replace'],
              propertyOrdering: ['search', 'replace'],
              properties: {
                search: {
                  type: Type.STRING,
                  description: 'Exact existing snippet from the file to match.',
                },
                replace: {
                  type: Type.STRING,
                  description: 'Replacement snippet.',
                },
              },
            },
          },
          content: {
            type: Type.STRING,
            description:
              'Complete updated contents of the file (only use for new files or small files when replacements are not practical).',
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
    '- Return valid JSON matching the schema with repo-relative paths.',
    '- For existing files, prefer `replacements` (exact `search` and `replace` snippets) so unrelated lines and regex escapes remain untouched; only use `content` for new files.',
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

  // Validate every path and prepare final file contents before writing any file (fail-closed).
  const preparedEdits = plan.edits.map((edit) => {
    const resolvedPath = assertSafeRepoPath(repoRoot, edit.path);
    let nextContent: string;

    if (edit.replacements && edit.replacements.length > 0) {
      let current = readFileSync(resolvedPath, 'utf8');
      for (const hunk of edit.replacements) {
        if (!current.includes(hunk.search)) {
          throw new Error(`Search snippet not found in ${edit.path}`);
        }
        current = current.replace(hunk.search, () => hunk.replace);
      }
      nextContent = current;
    } else if (edit.content !== undefined) {
      nextContent = edit.content;
    } else {
      throw new Error(`Edit for ${edit.path} has neither replacements nor content.`);
    }

    return { edit, resolvedPath, nextContent };
  });

  for (const { resolvedPath, nextContent } of preparedEdits) {
    mkdirSync(dirname(resolvedPath), { recursive: true });
    writeFileSync(resolvedPath, nextContent, 'utf8');
  }

  const modifiedFiles = preparedEdits.map(({ edit }) => edit.path);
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
