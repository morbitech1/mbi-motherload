import { expect, it } from 'vitest';
import { push, runJob } from './workflow';

/** Runs the publishing job for a commit. The stand-in for `gh` answers only the right question. */
function publish(commit: string, answer: string): { ok: boolean; published: boolean } {
  const { ok, log } = runJob('publish', push(commit), `
    gh() { [ "$*" = "api repos/owner/game/commits/master --jq .sha" ] || return 9; ${answer}; }
    npm() { :; }
    npx() { echo "uploaded with $*"; }`);
  return { ok, published: log.split('\n').includes('uploaded with --yes wrangler@4.177.0 deploy') };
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
