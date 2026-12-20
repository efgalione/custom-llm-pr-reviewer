import { describe, expect, it, vi } from 'vitest';
import { REVIEWER_CONFIG } from '../src/config/reviewer.config.js';
import {
  DEFAULT_MAX_DIFF_CHARS,
  LOCKFILE_EXCLUDE_PATHSPECS,
  buildReviewPrompt,
  estimateTokenCount,
  formatErrorMessage,
  loadDiffInput,
  parseCliArgs,
  resolveMaxDiffChars,
  resolveUnpushedBaseRef,
  reviewDiff,
  type GeminiClientLike,
  type ReviewMetrics,
} from '../src/index.js';
import {
  ReviewSchema,
  RISK_SEVERITIES,
  parseAndValidateReview,
  reviewJsonSchema,
  reviewResponseSchema,
  type ReviewResult,
} from '../src/schemas/review.schema.js';

function createMockClient(responseText: string | undefined): {
  client: GeminiClientLike;
  generateContent: ReturnType<typeof vi.fn>;
} {
  const generateContent = vi.fn().mockResolvedValue({ text: responseText });
  return {
    client: {
      models: { generateContent } as unknown as GeminiClientLike['models'],
    },
    generateContent,
  };
}

const VALID_REJECTED_REVIEW: ReviewResult = {
  summary: 'Introduces SQL injection, hardcoded JWT fallback secret, and secret logging.',
  risks: [
    {
      severity: 'CRITICAL',
      description: 'findUserByEmail interpolates untrusted email directly into SQL query.',
      suggestion: 'Restore parameterized query using $1 placeholder.',
    },
    {
      severity: 'HIGH',
      description: 'issueSessionToken logs the JWT secret in plaintext.',
      suggestion: 'Remove the secret and full user object from logs.',
    },
    {
      severity: 'LOW',
      description: 'deactivateUser swallows all errors in an empty catch block.',
      suggestion: 'Log the error with context before returning false or rethrow.',
    },
  ],
  releaseNote: 'Adds discount calculation, session token issuing, and user deactivation helpers.',
  approved: false,
};

const VALID_APPROVED_REVIEW: ReviewResult = {
  summary: 'Refactors date formatting helper with clear types and no functional regressions.',
  risks: [],
  releaseNote: 'Improves date formatting utility readability and type safety.',
  approved: true,
};

describe('REVIEWER_CONFIG', () => {
  it('pins the expected Gemini model, temperature, JSON mime type, and Architect/QA checklist', () => {
    expect(REVIEWER_CONFIG.model).toBe('gemini-2.5-flash');
    expect(REVIEWER_CONFIG.temperature).toBe(0.1);
    expect(REVIEWER_CONFIG.responseMimeType).toBe('application/json');
    expect(REVIEWER_CONFIG.systemInstruction.length).toBeGreaterThan(100);
    expect(REVIEWER_CONFIG.systemInstruction).toMatch(/Staff Software Architect/i);
    expect(REVIEWER_CONFIG.systemInstruction).toMatch(/Senior QA Engineer/i);
    expect(REVIEWER_CONFIG.systemInstruction).toMatch(/Security & Data Safety/i);
    expect(REVIEWER_CONFIG.systemInstruction).toMatch(/QA & Edge-Case Reliability/i);
    expect(REVIEWER_CONFIG.systemInstruction).toMatch(/Architecture & Contracts/i);
  });
});

describe('Schema alignment', () => {
  it('keeps ReviewSchema, reviewJsonSchema, and reviewResponseSchema keys synchronized', () => {
    const zodKeys = Object.keys(ReviewSchema.shape).sort();
    const jsonSchemaKeys = Object.keys(reviewJsonSchema.properties).sort();
    const geminiSchemaKeys = Object.keys(reviewResponseSchema.properties ?? {}).sort();

    expect(jsonSchemaKeys).toEqual(zodKeys);
    expect(geminiSchemaKeys).toEqual(zodKeys);
    expect([...reviewJsonSchema.required].sort()).toEqual(zodKeys);
    expect([...(reviewResponseSchema.required ?? [])].sort()).toEqual(zodKeys);
    expect(reviewJsonSchema.properties.risks.items.properties.severity.enum).toEqual([
      ...RISK_SEVERITIES,
    ]);
  });
});

describe('parseAndValidateReview', () => {
  it('parses and validates a valid rejected review payload', () => {
    const result = parseAndValidateReview(JSON.stringify(VALID_REJECTED_REVIEW));
    expect(result).toEqual(VALID_REJECTED_REVIEW);
  });

  it('parses and validates an approved review with no risks', () => {
    const result = parseAndValidateReview(JSON.stringify(VALID_APPROVED_REVIEW));
    expect(result).toEqual(VALID_APPROVED_REVIEW);
  });

  it('throws on undefined or blank response text', () => {
    expect(() => parseAndValidateReview(undefined)).toThrow(/empty response/i);
    expect(() => parseAndValidateReview('   \n  ')).toThrow(/empty response/i);
  });

  it('throws on invalid JSON (e.g. markdown-wrapped prose)', () => {
    expect(() => parseAndValidateReview('```json\n{"approved": true}\n```')).toThrow(
      /not valid JSON/i,
    );
  });

  it('rejects invalid severity enum value', () => {
    const invalid = {
      ...VALID_REJECTED_REVIEW,
      risks: [
        {
          severity: 'BLOCKER',
          description: 'Invalid severity level.',
          suggestion: 'Use one of LOW, MEDIUM, HIGH, CRITICAL.',
        },
      ],
    };

    expect(() => parseAndValidateReview(JSON.stringify(invalid))).toThrow(
      /schema validation/i,
    );
  });

  it('rejects missing required fields and wrong types', () => {
    const invalid = {
      summary: 'Missing releaseNote and wrong approved type.',
      risks: [],
      approved: 'yes',
    };

    expect(() => parseAndValidateReview(JSON.stringify(invalid))).toThrow(
      /schema validation/i,
    );
  });

  it('rejects unexpected extra keys due to strict schema', () => {
    const withExtraKey = {
      ...VALID_APPROVED_REVIEW,
      extraField: 'unexpected',
    };

    expect(() => parseAndValidateReview(JSON.stringify(withExtraKey))).toThrow(
      /schema validation/i,
    );
  });
});

describe('reviewDiff (mocked Gemini SDK)', () => {
  it('calls models.generateContent with versioned config and responseSchema', async () => {
    const sampleDiff = loadDiffInput('samples/sample.diff').content;
    const { client, generateContent } = createMockClient(
      JSON.stringify(VALID_REJECTED_REVIEW),
    );

    const result = await reviewDiff(sampleDiff, client);

    expect(result).toEqual(VALID_REJECTED_REVIEW);
    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(generateContent).toHaveBeenCalledWith({
      model: REVIEWER_CONFIG.model,
      contents: buildReviewPrompt(sampleDiff),
      config: {
        systemInstruction: REVIEWER_CONFIG.systemInstruction,
        temperature: REVIEWER_CONFIG.temperature,
        responseMimeType: REVIEWER_CONFIG.responseMimeType,
        responseSchema: reviewResponseSchema,
      },
    });
  });

  it('throws when Gemini returns malformed data matching no schema', async () => {
    const { client } = createMockClient(
      JSON.stringify({ summary: 'Broken', risks: 'not-an-array' }),
    );

    await expect(reviewDiff('+const x = 1;', client)).rejects.toThrow(
      /schema validation/i,
    );
  });

  it('throws before calling Gemini if diff is empty', async () => {
    const { client, generateContent } = createMockClient(
      JSON.stringify(VALID_APPROVED_REVIEW),
    );

    await expect(reviewDiff('   ', client)).rejects.toThrow(/empty diff/i);
    expect(generateContent).not.toHaveBeenCalled();
  });
});

describe('parseCliArgs', () => {
  it('parses default, file path, --include-lockfiles, and --help flags', () => {
    expect(parseCliArgs([])).toEqual({
      help: false,
      includeLockfiles: false,
      diffFilePath: undefined,
    });
    expect(parseCliArgs(['samples/sample.diff'])).toEqual({
      help: false,
      includeLockfiles: false,
      diffFilePath: 'samples/sample.diff',
    });
    expect(parseCliArgs(['--include-lockfiles'])).toEqual({
      help: false,
      includeLockfiles: true,
      diffFilePath: undefined,
    });
    expect(parseCliArgs(['--help'])).toEqual({
      help: true,
      includeLockfiles: false,
      diffFilePath: undefined,
    });
    expect(parseCliArgs(['-h'])).toEqual({
      help: true,
      includeLockfiles: false,
      diffFilePath: undefined,
    });
  });

  it('rejects --unpushed and combining --include-lockfiles with a diff file path', () => {
    expect(() => parseCliArgs(['--unpushed'])).toThrow(/Unknown option: --unpushed/i);
    expect(() => parseCliArgs(['--include-lockfiles', 'samples/sample.diff'])).toThrow(
      /Cannot combine --include-lockfiles/i,
    );
  });

  it('rejects unknown flags and extra positional arguments', () => {
    expect(() => parseCliArgs(['--unknown'])).toThrow(/Unknown option/i);
    expect(() => parseCliArgs(['a.diff', 'b.diff'])).toThrow(/Unexpected extra argument/i);
  });
});

describe('resolveUnpushedBaseRef', () => {
  it('prefers the configured upstream branch (@{u})', () => {
    const gitRunner = vi.fn().mockReturnValue('origin/feat-init\n');

    expect(resolveUnpushedBaseRef(gitRunner)).toBe('origin/feat-init');
    expect(gitRunner).toHaveBeenCalledWith([
      'rev-parse',
      '--abbrev-ref',
      '--symbolic-full-name',
      '@{u}',
    ]);
  });

  it('falls back to origin/HEAD when no upstream is configured', () => {
    const gitRunner = vi.fn((args: string[]) => {
      if (args.includes('@{u}')) {
        throw new Error('no upstream');
      }
      if (args.includes('refs/remotes/origin/HEAD')) {
        return 'origin/main\n';
      }
      throw new Error('unexpected call');
    });

    expect(resolveUnpushedBaseRef(gitRunner)).toBe('origin/main');
  });

  it('falls back to origin/main or origin/master when origin/HEAD is absent', () => {
    const gitRunner = vi.fn((args: string[]) => {
      if (args.includes('origin/master')) {
        return 'abc123\n';
      }
      throw new Error('not found');
    });

    expect(resolveUnpushedBaseRef(gitRunner)).toBe('origin/master');
  });

  it('throws a clear error when no upstream or remote base ref exists', () => {
    const gitRunner = vi.fn(() => {
      throw new Error('not found');
    });

    expect(() => resolveUnpushedBaseRef(gitRunner)).toThrow(
      /Could not determine an upstream or remote base branch/i,
    );
  });
});

describe('loadDiffInput', () => {
  it('reads an existing diff file', () => {
    const loaded = loadDiffInput('samples/sample.diff');
    expect(loaded.source).toBe('samples/sample.diff');
    expect(loaded.content).toContain('diff --git');
  });

  it('throws a clear error when the diff file does not exist', () => {
    expect(() => loadDiffInput('samples/does-not-exist.diff')).toThrow(
      /Diff file not found/i,
    );
  });

  it('falls back to committed unpushed changes via resolved upstream merge-base diff when working tree is clean', () => {
    const gitRunner = vi.fn((args: string[]) => {
      if (args[0] === 'diff' && args[1] === '--') {
        return '';
      }
      if (args[0] === 'diff' && args[1] === '--cached') {
        return '';
      }
      if (args[0] === 'ls-files') {
        return '';
      }
      if (args[0] === 'rev-parse') {
        return 'origin/feat-init\n';
      }
      if (args[0] === 'diff' && args[1] === 'origin/feat-init...HEAD') {
        return 'diff --git a/src/a.ts b/src/a.ts\n+export const ok = true;\n';
      }
      throw new Error(`Unexpected git args: ${args.join(' ')}`);
    });

    const loaded = loadDiffInput(undefined, { gitRunner });

    expect(loaded.source).toBe('git diff origin/feat-init...HEAD');
    expect(loaded.content).toContain('export const ok = true;');
  });

  it('throws a clear error when working tree is clean and there are no unpushed commits', () => {
    const gitRunner = vi.fn((args: string[]) => {
      if (args[0] === 'rev-parse') {
        return 'origin/main\n';
      }
      return '';
    });

    expect(() => loadDiffInput(undefined, { gitRunner })).toThrow(
      /No unstaged, staged, or untracked changes found.*committed unpushed changes/i,
    );
  });

  it('rejects combining includeLockfiles option with a diff file path', () => {
    expect(() => loadDiffInput('samples/sample.diff', { includeLockfiles: true })).toThrow(
      /Cannot combine --include-lockfiles/i,
    );
  });

  it('loads only unstaged changes in default mode and excludes lockfiles by default', () => {
    const gitRunner = vi.fn((args: string[]) => {
      if (args[0] === 'diff' && args[1] === '--') {
        return 'diff --git a/src/unstaged.ts b/src/unstaged.ts\n+export const unstaged = 1;\n';
      }
      if (args[0] === 'diff' && args[1] === '--cached') {
        return '';
      }
      if (args[0] === 'ls-files') {
        return '';
      }
      throw new Error(`Unexpected git args: ${args.join(' ')}`);
    });

    const loaded = loadDiffInput(undefined, { gitRunner });

    expect(loaded.source).toBe('git diff');
    expect(loaded.content).toContain('export const unstaged = 1;');
    expect(gitRunner).toHaveBeenCalledWith(['diff', '--', ...LOCKFILE_EXCLUDE_PATHSPECS]);
    expect(gitRunner).toHaveBeenCalledWith([
      'diff',
      '--cached',
      '--',
      ...LOCKFILE_EXCLUDE_PATHSPECS,
    ]);
    expect(gitRunner).toHaveBeenCalledWith([
      'ls-files',
      '--others',
      '--exclude-standard',
      '--',
      ...LOCKFILE_EXCLUDE_PATHSPECS,
    ]);
  });

  it('loads only staged changes in default mode', () => {
    const gitRunner = vi.fn((args: string[]) => {
      if (args[0] === 'diff' && args[1] === '--') {
        return '';
      }
      if (args[0] === 'diff' && args[1] === '--cached') {
        return 'diff --git a/src/staged.ts b/src/staged.ts\n+export const staged = 1;\n';
      }
      if (args[0] === 'ls-files') {
        return '';
      }
      throw new Error(`Unexpected git args: ${args.join(' ')}`);
    });

    const loaded = loadDiffInput(undefined, { gitRunner });

    expect(loaded.source).toBe('git diff');
    expect(loaded.content).toContain('export const staged = 1;');
  });

  it('loads only untracked files in default mode, handling --no-index exit code 1 and skipping binary/empty files', () => {
    const gitRunner = vi.fn((args: string[]) => {
      if (args[0] === 'diff' && args[1] === '--') {
        return '';
      }
      if (args[0] === 'diff' && args[1] === '--cached') {
        return '';
      }
      if (args[0] === 'ls-files') {
        return 'src/new.ts\nempty.txt\nlogo.png\n';
      }
      if (args[0] === 'diff' && args[1] === '--no-index') {
        const target = args[4];
        if (target === 'src/new.ts') {
          throw Object.assign(new Error('Command failed with exit code 1'), {
            status: 1,
            stdout: 'diff --git a/dev/null b/src/new.ts\nnew file mode 100644\n+export const created = true;\n',
          });
        }
        if (target === 'empty.txt') {
          return '';
        }
        if (target === 'logo.png') {
          throw Object.assign(new Error('Command failed with exit code 1'), {
            status: 1,
            stdout: 'diff --git a/dev/null b/logo.png\nBinary files /dev/null and b/logo.png differ\n',
          });
        }
      }
      throw new Error(`Unexpected git args: ${args.join(' ')}`);
    });

    const loaded = loadDiffInput(undefined, { gitRunner });

    expect(loaded.source).toBe('git diff');
    expect(loaded.content).toContain('export const created = true;');
    expect(loaded.content).not.toContain('logo.png');
    expect(gitRunner).toHaveBeenCalledWith([
      'ls-files',
      '--others',
      '--exclude-standard',
      '--',
      ...LOCKFILE_EXCLUDE_PATHSPECS,
    ]);
    expect(gitRunner).toHaveBeenCalledWith(['diff', '--no-index', '--', '/dev/null', 'src/new.ts']);
  });

  it('combines unstaged, staged, and untracked changes into a single LoadedDiff', () => {
    const gitRunner = vi.fn((args: string[]) => {
      if (args[0] === 'diff' && args[1] === '--') {
        return 'diff --git a/src/a.ts b/src/a.ts\n+const a = 1;\n';
      }
      if (args[0] === 'diff' && args[1] === '--cached') {
        return 'diff --git a/src/b.ts b/src/b.ts\n+const b = 2;\n';
      }
      if (args[0] === 'ls-files') {
        return 'src/c.ts\n';
      }
      if (args[0] === 'diff' && args[1] === '--no-index' && args[4] === 'src/c.ts') {
        return 'diff --git a/dev/null b/src/c.ts\n+const c = 3;\n';
      }
      throw new Error(`Unexpected git args: ${args.join(' ')}`);
    });

    const loaded = loadDiffInput(undefined, { gitRunner });

    expect(loaded.source).toBe('git diff');
    expect(loaded.content).toContain('const a = 1;');
    expect(loaded.content).toContain('const b = 2;');
    expect(loaded.content).toContain('const c = 3;');
  });

  it('throws a descriptive error mentioning --include-lockfiles when no changes remain after exclusion', () => {
    const gitRunner = vi.fn((args: string[]) => {
      if (args[0] === 'diff' && args[1] === '--') {
        return '';
      }
      if (args[0] === 'diff' && args[1] === '--cached') {
        return '';
      }
      if (args[0] === 'ls-files') {
        return '';
      }
      if (args[0] === 'rev-parse' || args[0] === 'symbolic-ref') {
        throw new Error('no upstream');
      }
      throw new Error(`Unexpected git args: ${args.join(' ')}`);
    });

    expect(() => loadDiffInput(undefined, { gitRunner })).toThrow(
      /No unstaged, staged, or untracked changes found.*--include-lockfiles/i,
    );
  });

  it('includes lockfiles in working tree and unpushed fallback modes when includeLockfiles is true', () => {
    const defaultRunner = vi.fn((args: string[]) => {
      if (args.length === 1 && args[0] === 'diff') {
        return 'diff --git a/package-lock.json b/package-lock.json\n+  "version": "1.0.1"\n';
      }
      if (args.length === 2 && args[0] === 'diff' && args[1] === '--cached') {
        return '';
      }
      if (args.length === 3 && args[0] === 'ls-files') {
        return '';
      }
      throw new Error(`Unexpected git args: ${args.join(' ')}`);
    });

    const defaultLoaded = loadDiffInput(undefined, {
      includeLockfiles: true,
      gitRunner: defaultRunner,
    });
    expect(defaultLoaded.content).toContain('package-lock.json');
    expect(defaultRunner).toHaveBeenCalledWith(['diff']);

    const unpushedRunner = vi.fn((args: string[]) => {
      if (args.length === 1 && args[0] === 'diff') {
        return '';
      }
      if (args.length === 2 && args[0] === 'diff' && args[1] === '--cached') {
        return '';
      }
      if (args.length === 3 && args[0] === 'ls-files') {
        return '';
      }
      if (args[0] === 'rev-parse') {
        return 'origin/main\n';
      }
      if (args.length === 2 && args[0] === 'diff' && args[1] === 'origin/main...HEAD') {
        return 'diff --git a/yarn.lock b/yarn.lock\n+pkg@1.0.0\n';
      }
      throw new Error(`Unexpected git args: ${args.join(' ')}`);
    });

    const unpushedLoaded = loadDiffInput(undefined, {
      includeLockfiles: true,
      gitRunner: unpushedRunner,
    });
    expect(unpushedLoaded.source).toBe('git diff origin/main...HEAD');
    expect(unpushedLoaded.content).toContain('yarn.lock');
    expect(unpushedRunner).toHaveBeenCalledWith(['diff', 'origin/main...HEAD']);
  });
});

describe('formatErrorMessage', () => {
  it('unwraps nested error causes with error codes and redacts API keys', () => {
    const cause = Object.assign(
      new Error('getaddrinfo ENOTFOUND generativelanguage.googleapis.com?key=AIzaSecret123'),
      { code: 'ENOTFOUND' },
    );
    const wrapped = new TypeError('fetch failed', { cause });

    const formatted = formatErrorMessage(wrapped);
    expect(formatted).toContain('fetch failed');
    expect(formatted).toContain('ENOTFOUND');
    expect(formatted).toContain('[REDACTED]');
    expect(formatted).not.toContain('AIzaSecret123');
  });

  it('handles non-Error values cleanly', () => {
    expect(formatErrorMessage('plain failure')).toBe('plain failure');
  });
});

describe('Diff size guardrail and telemetry', () => {
  it('estimates tokens and resolves max diff chars from defaults or env', () => {
    expect(estimateTokenCount('12345678')).toBe(2);
    expect(resolveMaxDiffChars(undefined)).toBe(DEFAULT_MAX_DIFF_CHARS);
    expect(resolveMaxDiffChars('5000')).toBe(5000);
    expect(() => resolveMaxDiffChars('0')).toThrow(/Invalid PR_REVIEWER_MAX_DIFF_CHARS/i);
    expect(() => resolveMaxDiffChars('abc')).toThrow(/Invalid PR_REVIEWER_MAX_DIFF_CHARS/i);
  });

  it('rejects oversized diffs before calling Gemini', async () => {
    const { client, generateContent } = createMockClient(
      JSON.stringify(VALID_APPROVED_REVIEW),
    );

    await expect(
      reviewDiff('+const a = 1234567890;', client, { maxDiffChars: 10 }),
    ).rejects.toThrow(/exceeds limit of 10 chars/i);
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('emits duration and usageMetadata metrics via onMetrics', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify(VALID_APPROVED_REVIEW),
      usageMetadata: {
        promptTokenCount: 120,
        candidatesTokenCount: 45,
        totalTokenCount: 165,
      },
    });
    const client = {
      models: { generateContent } as unknown as GeminiClientLike['models'],
    };

    let captured: ReviewMetrics | undefined;
    const result = await reviewDiff('+const ok = true;', client, {
      onMetrics: (metrics) => {
        captured = metrics;
      },
    });

    expect(result).toEqual(VALID_APPROVED_REVIEW);
    expect(captured).toBeDefined();
    expect(captured?.diffChars).toBe('+const ok = true;'.length);
    expect(captured?.estimatedInputTokens).toBe(5);
    expect(captured?.promptTokenCount).toBe(120);
    expect(captured?.candidatesTokenCount).toBe(45);
    expect(captured?.totalTokenCount).toBe(165);
    expect(captured?.durationMs).toBeGreaterThanOrEqual(0);
  });
});
