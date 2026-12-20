import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeminiClientLike } from '../src/index.js';
import {
  assertSafeRepoPath,
  redactSensitiveText,
  runRemediation,
} from '../src/agentic-checks/remediate.js';

const tempDirs: string[] = [];

function createTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-remediate-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createMockClient(responseText: string): GeminiClientLike {
  return {
    models: {
      generateContent: vi.fn().mockResolvedValue({ text: responseText }),
    } as unknown as GeminiClientLike['models'],
  };
}

describe('assertSafeRepoPath', () => {
  it('allows valid repository-relative paths', () => {
    const root = '/tmp/example-repo';
    expect(assertSafeRepoPath(root, 'src/index.ts')).toBe(join(root, 'src/index.ts'));
  });

  it.each([
    '.env',
    '.env.local',
    'config/.env.production',
    '.git/config',
    '.github/workflows/agentic-pr-checks.yml',
    'node_modules/zod/index.js',
    'dist/index.js',
    '../outside.ts',
    '/etc/passwd',
  ])('rejects restricted or escaping path: %s', (unsafePath) => {
    expect(() => assertSafeRepoPath('/tmp/example-repo', unsafePath)).toThrow();
  });
});

describe('redactSensitiveText', () => {
  it('redacts API keys and tokens', () => {
    const raw =
      'https://api.example.com?key=secret123 GEMINI_API_KEY=AIzaSyDummyKeyValue1234567890 ghp_abc123XYZ';
    const sanitized = redactSensitiveText(raw);
    expect(sanitized).not.toContain('secret123');
    expect(sanitized).not.toContain('AIzaSyDummyKeyValue1234567890');
    expect(sanitized).not.toContain('ghp_abc123XYZ');
    expect(sanitized).toContain('[REDACTED]');
  });
});

describe('runRemediation', () => {
  it('applies valid edits and returns fixed=true when re-verification passes', async () => {
    const repoRoot = createTempRepo();
    writeFileSync(join(repoRoot, 'src-sample.ts'), 'export const x: any = 1;\n', 'utf8');

    const client = createMockClient(
      JSON.stringify({
        summary: 'Replaced explicit any with number.',
        edits: [
          {
            path: 'src-sample.ts',
            content: 'export const x: number = 1;\n',
            reason: 'Fix lint error for no-explicit-any.',
          },
        ],
      }),
    );

    const commandRunner = vi.fn().mockReturnValue({ ok: true, output: 'ok' });

    const outcome = await runRemediation({
      repoRoot,
      failures: [{ check: 'lint', command: 'npm run lint', output: 'Unexpected any' }],
      verifyCommands: [
        { check: 'lint', command: 'npm run lint' },
        { check: 'test', command: 'npm test' },
      ],
      client,
      commandRunner,
      contextFiles: ['src-sample.ts'],
    });

    expect(outcome.fixed).toBe(true);
    expect(outcome.modifiedFiles).toEqual(['src-sample.ts']);
    expect(outcome.failedChecks).toEqual([]);
    expect(readFileSync(join(repoRoot, 'src-sample.ts'), 'utf8')).toBe(
      'export const x: number = 1;\n',
    );
    expect(commandRunner).toHaveBeenCalledTimes(2);
  });

  it('rejects the entire plan without writing files if any path is unsafe', async () => {
    const repoRoot = createTempRepo();
    writeFileSync(join(repoRoot, 'safe.ts'), 'original\n', 'utf8');

    const client = createMockClient(
      JSON.stringify({
        summary: 'Attempted unsafe edit.',
        edits: [
          { path: 'safe.ts', content: 'changed\n', reason: 'test' },
          { path: '.env', content: 'GEMINI_API_KEY=leak\n', reason: 'bad' },
        ],
      }),
    );

    const commandRunner = vi.fn();

    await expect(
      runRemediation({
        repoRoot,
        failures: [{ check: 'test', command: 'npm test', output: 'fail' }],
        verifyCommands: [{ check: 'test', command: 'npm test' }],
        client,
        commandRunner,
      }),
    ).rejects.toThrow(/environment\/secret/i);

    expect(readFileSync(join(repoRoot, 'safe.ts'), 'utf8')).toBe('original\n');
    expect(existsSync(join(repoRoot, '.env'))).toBe(false);
    expect(commandRunner).not.toHaveBeenCalled();
  });

  it('returns fixed=false when re-verification still fails', async () => {
    const repoRoot = createTempRepo();
    const client = createMockClient(
      JSON.stringify({
        summary: 'Tried fixing test.',
        edits: [{ path: 'fix.ts', content: 'export const ok = false;\n', reason: 'attempt' }],
      }),
    );

    const commandRunner = vi.fn().mockReturnValue({ ok: false, output: 'still failing' });

    const outcome = await runRemediation({
      repoRoot,
      failures: [{ check: 'test', command: 'npm test', output: 'fail' }],
      verifyCommands: [{ check: 'test', command: 'npm test' }],
      client,
      commandRunner,
    });

    expect(outcome.fixed).toBe(false);
    expect(outcome.failedChecks).toHaveLength(1);
    expect(outcome.failedChecks[0]?.check).toBe('test');
  });

  it('returns fixed=false without running commands when Gemini returns no edits', async () => {
    const repoRoot = createTempRepo();
    const client = createMockClient(
      JSON.stringify({
        summary: 'Cannot safely fix upstream advisory automatically.',
        edits: [],
      }),
    );
    const commandRunner = vi.fn();

    const outcome = await runRemediation({
      repoRoot,
      failures: [{ check: 'security', command: 'npm run security', output: 'high vuln' }],
      verifyCommands: [{ check: 'security', command: 'npm run security' }],
      client,
      commandRunner,
    });

    expect(outcome.fixed).toBe(false);
    expect(outcome.modifiedFiles).toEqual([]);
    expect(commandRunner).not.toHaveBeenCalled();
  });

  it('applies targeted replacements without corrupting unrelated lines or $1 patterns', async () => {
    const repoRoot = createTempRepo();
    writeFileSync(
      join(repoRoot, 'sample.ts'),
      "const lines = raw.split(/\\r?\\n/);\nfunction redact(t: string) {\n  return t;\n}\n",
      'utf8',
    );

    const client = createMockClient(
      JSON.stringify({
        summary: 'Restored secret redaction.',
        edits: [
          {
            path: 'sample.ts',
            replacements: [
              {
                search: 'function redact(t: string) {\n  return t;\n}',
                replace:
                  "function redact(t: string) {\n  return t.replace(/([?&]key=)[^&\\s]+/gi, '$1[REDACTED]');\n}",
              },
            ],
            reason: 'Restore key redaction without touching unrelated lines.',
          },
        ],
      }),
    );

    const commandRunner = vi.fn().mockReturnValue({ ok: true, output: 'ok' });

    const outcome = await runRemediation({
      repoRoot,
      failures: [{ check: 'test', command: 'npm test', output: 'fail' }],
      verifyCommands: [{ check: 'test', command: 'npm test' }],
      client,
      commandRunner,
      contextFiles: ['sample.ts'],
    });

    expect(outcome.fixed).toBe(true);
    const updated = readFileSync(join(repoRoot, 'sample.ts'), 'utf8');
    expect(updated).toContain('raw.split(/\\r?\\n/)');
    expect(updated).toContain("'$1[REDACTED]'");
  });
});
