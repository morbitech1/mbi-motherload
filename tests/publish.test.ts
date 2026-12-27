import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import workflow from '../.github/workflows/ci.yml?raw';

/** The last step of the publishing job, exactly as GitHub runs it. */
const step = workflow.slice(workflow.indexOf('newest=$(gh api')).split(/\r?\n {8}env:/)[0] ?? '';

// On Windows, plain "bash" can be a different one, so this takes the one that comes with Git.
const bash = process.platform === 'win32'
  ? resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe')
  : '/bin/bash';

/** Runs the step for a commit, with stand-ins for `gh` and `npx`. The one for `gh` answers only the right question. */
function publish(commit: string, answer: string): { ok: boolean; published: boolean } {
  const script = `gh() { [ "$*" = "api repos/owner/game/commits/master --jq .sha" ] || return 9; ${answer}; }
npx() { echo "uploaded with $*"; }
${step}`;
  const { status, stdout, error } = spawnSync(bash, ['-e', '-c', script], {
    env: { PATH: '', GITHUB_REPOSITORY: 'owner/game', GITHUB_SHA: commit, WRANGLER: 'wrangler' }, encoding: 'utf8',
  });
  if (error) throw error;
  return { ok: status === 0, published: stdout.split('\n').includes('uploaded with --yes wrangler deploy') };
}

it('publishes the newest commit on master', () => {
  expect(publish('b', 'echo b')).toEqual({ ok: true, published: true });
});

it('does not put an older commit back', () => {
  expect(publish('a', 'echo b')).toEqual({ ok: true, published: false });
});

it('fails without publishing when GitHub does not answer', () => {
  expect(publish('b', 'return 1')).toEqual({ ok: false, published: false });
});
