import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import file from '../.github/workflows/ci.yml?raw';

export const workflow = file.replaceAll('\r\n', '\n');

/** The script of the step that contains some text, exactly as GitHub runs it. */
export function scriptWith(text: string): string {
  const scripts = [...workflow.matchAll(/^ {8}run: \|\n((?:(?: {10}.*)?\n)+)/gm)].map(([, script = '']) => script.replace(/^ {10}/gm, ''));
  const [only, ...others] = scripts.filter((script) => script.includes(text));
  if (only === undefined || others.length > 0) throw new Error(`"${text}" is not in exactly one step`);
  return only;
}

// On Windows, plain "bash" can be a different one, so this takes the one that comes with Git.
const bash = process.platform === 'win32'
  ? resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe')
  : '/bin/bash';

export interface Result {
  readonly ok: boolean;
  readonly log: string;
  /** What the step hands to later steps. */
  readonly output: string;
}

/** Runs a script the way GitHub does. `standIns` are shell functions for `gh` and `npx`, the only programs it finds. */
export function run(script: string, standIns: string, env: Readonly<Record<string, string>>): Result {
  const folder = mkdtempSync(join(tmpdir(), 'gravelheart-'));
  const output = join(folder, 'output');
  const wrangler = join(folder, 'wrangler.json');
  try {
    writeFileSync(output, '');
    const { status, stdout, stderr, error } = spawnSync(bash, ['-e', '-c', `${standIns}\n${script}`], {
      env: { PATH: '', GITHUB_REPOSITORY: 'owner/game', GITHUB_OUTPUT: output, WRANGLER_OUTPUT_FILE_PATH: wrangler, WRANGLER: 'wrangler', ...env },
      encoding: 'utf8',
    });
    if (error) throw error;
    return { ok: status === 0, log: stdout + stderr, output: readFileSync(output, 'utf8') };
  } finally {
    for (const path of [output, wrangler]) rmSync(path, { force: true });
    rmdirSync(folder);
  }
}
