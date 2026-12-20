import { describe, expect, it, vi } from 'vitest';
import {
  buildRemediationBranchName,
  createOrUpdateRemediationPr,
  parseAgenticFixArgs,
} from '../scripts/agentic-fix.js';

describe('buildRemediationBranchName', () => {
  it('formats deterministic remediation branch name', () => {
    expect(buildRemediationBranchName(42)).toBe('agentic-fix/pr-42');
  });

  it('rejects invalid PR numbers', () => {
    expect(() => buildRemediationBranchName(0)).toThrow();
    expect(() => buildRemediationBranchName(-3)).toThrow();
  });
});

describe('parseAgenticFixArgs', () => {
  it('parses --pr, --base, and optional --logs-dir', () => {
    expect(
      parseAgenticFixArgs(['--pr', '42', '--base', 'feat/example', '--logs-dir', '/tmp/logs']),
    ).toEqual({
      prNumber: 42,
      baseBranch: 'feat/example',
      logsDir: '/tmp/logs',
    });
  });

  it('refuses to target an agentic-fix branch to prevent loops', () => {
    expect(() => parseAgenticFixArgs(['--pr', '42', '--base', 'agentic-fix/pr-42'])).toThrow(
      /remediation branch/i,
    );
  });
});

describe('createOrUpdateRemediationPr', () => {
  it('creates a new PR targeting the analyzed PR branch without auto-merge', () => {
    const calls: Array<{ bin: string; args: string[] }> = [];
    const execFile = vi.fn((bin: string, args: string[]) => {
      calls.push({ bin, args });
      if (bin === 'gh' && args[0] === 'pr' && args[1] === 'list') {
        return '0\n';
      }
      return '';
    });

    const result = createOrUpdateRemediationPr({
      repoRoot: '/tmp/repo',
      prNumber: 42,
      baseBranch: 'feat/example',
      summary: 'Fixed lint error.',
      modifiedFiles: ['src/index.ts'],
      execFile,
    });

    expect(result).toEqual({
      branch: 'agentic-fix/pr-42',
      prCreated: true,
      prUpdated: false,
    });

    const prCreateCall = calls.find((c) => c.bin === 'gh' && c.args[1] === 'create');
    expect(prCreateCall).toBeDefined();
    expect(prCreateCall?.args).toContain('--base');
    expect(prCreateCall?.args).toContain('feat/example');
    expect(prCreateCall?.args).toContain('--head');
    expect(prCreateCall?.args).toContain('agentic-fix/pr-42');
    expect(prCreateCall?.args).not.toContain('--auto');

    const mergeCall = calls.find((c) => c.bin === 'gh' && c.args[1] === 'merge');
    expect(mergeCall).toBeUndefined();
  });

  it('updates existing PR branch without creating a duplicate PR', () => {
    const calls: Array<{ bin: string; args: string[] }> = [];
    const execFile = vi.fn((bin: string, args: string[]) => {
      calls.push({ bin, args });
      if (bin === 'gh' && args[0] === 'pr' && args[1] === 'list') {
        return '1\n';
      }
      return '';
    });

    const result = createOrUpdateRemediationPr({
      repoRoot: '/tmp/repo',
      prNumber: 42,
      baseBranch: 'feat/example',
      summary: 'Updated fix.',
      modifiedFiles: ['src/index.ts'],
      execFile,
    });

    expect(result).toEqual({
      branch: 'agentic-fix/pr-42',
      prCreated: false,
      prUpdated: true,
    });

    const prCreateCall = calls.find((c) => c.bin === 'gh' && c.args[1] === 'create');
    expect(prCreateCall).toBeUndefined();
  });
});
