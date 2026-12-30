import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { vi } from 'vitest';
import text from '../.github/workflows/ci.yml?raw';

// A job starts several shells, and a busy Windows computer needs seconds for that. This counts for every test file that reads this one.
vi.setConfig({ testTimeout: 30_000 });

type Texts = Readonly<Record<string, string>>;

export interface Step {
  readonly id?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly with?: Texts;
  readonly run?: string;
  readonly env?: Texts;
}

export interface Job {
  readonly needs?: string | readonly string[];
  readonly strategy?: { readonly 'fail-fast': string; readonly matrix: Readonly<Record<string, readonly string[]>> };
  readonly if?: string;
  readonly permissions: Texts;
  readonly env?: Texts;
  readonly steps: readonly Step[];
}

interface Workflow {
  readonly on: { readonly pull_request: { readonly types: readonly string[] }; readonly push: { readonly branches: readonly string[] } };
  readonly permissions: Texts;
  readonly env: Texts;
  readonly concurrency: Texts;
  readonly jobs: Readonly<Record<string, Job>>;
}

/** Reads the part of YAML that the workflow uses, and fails on anything else. */
function parse(source: string): unknown {
  const lines = source.split(/\r?\n/);
  let at = 0;
  const depth = (line: string): number => line.search(/\S/);
  const skip = (): string => {
    while (at < lines.length && /^\s*(#|$)/.test(lines[at] ?? '')) at++;
    return lines[at] ?? '';
  };
  const scalar = (value: string): unknown => {
    if (value === '{}') return {};
    const list = /^\[(.*)\]$/.exec(value)?.[1];
    return list === undefined ? value.replace(/ #.*$/, '').replace(/^'(.*)'$/, '$1') : list.split(', ');
  };
  const block = (indent: number): string => {
    const start = at;
    while (at < lines.length && (lines[at] === '' || depth(lines[at] ?? '') > indent)) at++;
    return `${lines.slice(start, at).map((line) => line.slice(indent + 2)).join('\n').trimEnd()}\n`;
  };
  const node = (indent: number): unknown => {
    if (/^\s*- /.test(skip())) {
      const items: unknown[] = [];
      while (depth(skip()) === indent && /^\s*- /.test(lines[at] ?? '')) {
        lines[at] = (lines[at] ?? '').replace('- ', '  ');
        items.push(node(indent + 2));
      }
      return items;
    }
    const map: Record<string, unknown> = {};
    while (depth(skip()) === indent) {
      const [, key, value] = /^ *([\w-]+):(?: (.+))?$/.exec(lines[at++] ?? '') ?? [];
      if (key === undefined || key in map) throw new Error(`cannot read line ${at} of the workflow`);
      if (value === '|') map[key] = block(indent);
      else map[key] = value === undefined ? (depth(skip()) > indent ? node(depth(skip())) : {}) : scalar(value);
    }
    return map;
  };
  const result = node(0);
  if (at < lines.length) throw new Error(`cannot read line ${at + 1} of the workflow`);
  return result;
}

export const source = text;
export const workflow = parse(text) as Workflow;

/** What started a run. */
export interface Run {
  readonly event_name: 'push' | 'pull_request';
  readonly ref: string;
  readonly sha: string;
  readonly run_attempt: string;
  readonly event: { readonly action?: string; readonly pull_request?: { readonly number: number; readonly head: { readonly sha: string } } };
}

export const push = (sha: string): Run => ({ event_name: 'push', ref: 'refs/heads/master', sha, run_attempt: '1', event: {} });

/** A pull request with `b` as its last commit. */
export const pull = (number: number, action: string): Run =>
  ({ event_name: 'pull_request', ref: `refs/pull/${number}/merge`, sha: `merge${number}`, run_attempt: '1', event: { action, pull_request: { number, head: { sha: 'b' } } } });

/** GitHub runs a merged pull request on the branch it went into. */
export const merged = (number: number): Run => ({ ...pull(number, 'closed'), ref: 'refs/heads/master' });

/** Works out the `${{ }}` parts of a text. The ones used here mean the same in JavaScript, but GitHub also allows a missing part. */
export function evaluate(value: string, contexts: Readonly<Record<string, unknown>>): string {
  return value.replace(/\$\{\{ (.+?) \}\}/g, (_, expression: string) =>
    String(new Function(...Object.keys(contexts), `return ${expression.replaceAll('.', '?.')}`)(...Object.values(contexts)) ?? ''));
}

const holds = (condition: string, contexts: Readonly<Record<string, unknown>>): boolean => !['', 'false', '0'].includes(evaluate(condition, contexts));
const all = (texts: Texts | undefined, contexts: Readonly<Record<string, unknown>>): Texts =>
  Object.fromEntries(Object.entries(texts ?? {}).map(([key, value]) => [key, evaluate(value, contexts)]));

/** The jobs that run if all goes well. A job is also skipped when one that it needs is, unless it always runs. */
export function jobsFor(github: Run): string[] {
  const names: string[] = [];
  for (const [name, { needs, if: condition = 'true' }] of Object.entries(workflow.jobs)) {
    const canRun = condition.includes('always()') || [needs ?? []].flat().every((other) => names.includes(other));
    if (canRun && holds(condition, { github, always: () => true })) names.push(name);
  }
  return names;
}

// On Windows, plain "bash" can be a different one, so this takes the one that comes with Git.
const bash = process.platform === 'win32'
  ? resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe')
  : '/bin/bash';

export interface Result {
  readonly ok: boolean;
  readonly log: string;
  /** The actions that ran, without their version, each with its settings. */
  readonly actions: readonly (readonly [string, Texts])[];
}

/**
 * Runs a job the way GitHub does, with its own conditions and environment. Actions are only noted down.
 * `standIns` are shell functions for `gh`, `npm`, and `npx`, the only programs that a script finds. `more` is what else
 * its texts can name, such as `matrix` and `needs`.
 */
export function runJob(name: string, github: Run, standIns: string, token = 'token', more: Readonly<Record<string, unknown>> = {}): Result {
  const job = workflow.jobs[name];
  if (!job) throw new Error(`no job ${name}`);
  const folder = mkdtempSync(join(tmpdir(), 'gravelheart-'));
  const workspace = join(folder, 'workspace');
  const output = join(folder, 'output');
  mkdirSync(workspace);
  const steps: Record<string, { outputs: Texts }> = {};
  const actions: [string, Texts][] = [];
  let ok = true;
  let log = '';
  try {
    const contexts = {
      github: { ...github, token: 'github', repository: 'owner/game' }, runner: { temp: folder }, steps,
      secrets: { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: 'account' }, cancelled: () => false, ...more,
    };
    const jobEnv = { ...all(workflow.env, contexts), ...all(job.env, contexts) };
    for (const step of job.steps) {
      if (!ok && !step.if?.includes('cancelled()')) continue;
      if (!holds(step.if ?? 'true', { ...contexts, env: jobEnv })) continue;
      if (step.uses !== undefined) actions.push([step.uses.replace(/@.*/, ''), all(step.with, contexts)]);
      if (step.run === undefined) continue;
      writeFileSync(output, '');
      const { status, stdout, stderr, error } = spawnSync(bash, ['-e', '-c', `${standIns}\n${step.run}`], {
        env: { PATH: '', GITHUB_REPOSITORY: 'owner/game', GITHUB_SHA: github.sha, GITHUB_OUTPUT: output, ...jobEnv, ...all(step.env, { ...contexts, env: jobEnv }) },
        cwd: workspace, encoding: 'utf8',
      });
      if (error) throw error;
      ok &&= status === 0;
      log += stdout + stderr;
      if (step.id !== undefined) steps[step.id] = { outputs: Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map((line) => line.split(/=(.*)/s))) };
    }
    return { ok, log, actions };
  } finally {
    for (const file of [output, join(folder, 'wrangler.json'), join(workspace, 'wrangler.json')]) rmSync(file, { force: true });
    for (const empty of [workspace, folder]) rmdirSync(empty);
  }
}
