import { describe, expect, it } from 'vitest';
import { run, scriptWith, workflow, type Result } from './workflow';

interface Run {
  readonly event_name: 'push' | 'pull_request';
  readonly ref: string;
  readonly sha: string;
  readonly event: { readonly action?: string; readonly pull_request?: { readonly number: number } };
}

const push = (sha: string): Run => ({ event_name: 'push', ref: 'refs/heads/master', sha, event: {} });
/** GitHub runs a merged pull request on the branch it went into. */
const pull = (number: number, action: string, ref = `refs/pull/${number}/merge`): Run =>
  ({ event_name: 'pull_request', ref, sha: `${action}${number}`, event: { action, pull_request: { number } } });

/** Works out a `${{ }}` expression. The ones used here mean the same in JavaScript, but GitHub also allows a missing part. */
function evaluate(expression: string | undefined, contexts: Readonly<Record<string, unknown>>): unknown {
  if (expression === undefined) throw new Error('expression not found');
  return new Function(...Object.keys(contexts), `return ${expression.replaceAll('.', '?.')}`)(...Object.values(contexts));
}

const jobs = new Map(workflow.slice(workflow.indexOf('\njobs:\n')).split(/\n {2}(?=[a-z-]+:\n)/).slice(1)
  .map((text) => [text.slice(0, text.indexOf(':')), text]));

/** The jobs that run. A job is also skipped when the one it needs is. */
function running(github: Run): string[] {
  const names: string[] = [];
  for (const [name, text] of jobs) {
    const needs = /^ {4}needs: (.+)$/m.exec(text)?.[1];
    if (needs !== undefined && !names.includes(needs)) continue;
    if (evaluate(/^ {4}if: \$\{\{ (.+) \}\}$/m.exec(text)?.[1], { github })) names.push(name);
  }
  return names;
}

/** The steps of a job, and the ones of them that run with or without the Cloudflare secrets. */
const stepsOf = (job: string): string[] => (jobs.get(job) ?? '').split(/\n {6}(?=- )/).slice(1);
const runningSteps = (job: string, secrets: boolean): string[] => stepsOf(job).filter((step) =>
  evaluate(/^(?:- | {8})if: \$\{\{ (.+) \}\}$/m.exec(step)?.[1], { env: { READY: String(secrets) }, steps: {} }));

const group = (github: Run): unknown => evaluate(/^ {2}group: ci-\$\{\{ (.+) \}\}$/m.exec(workflow)?.[1], { github });
const replaces = (github: Run): unknown => evaluate(/^ {2}cancel-in-progress: \$\{\{ (.+) \}\}$/m.exec(workflow)?.[1], { github });

describe('the workflow', () => {
  it('starts for new commits, and when a pull request opens or closes', () => {
    expect(workflow).toContain('\n  pull_request:\n    types: [opened, reopened, synchronize, closed]\n');
  });

  it.each(['opened', 'reopened', 'synchronize'])('checks and previews a pull request that is %s', (action) => {
    expect(running(pull(16, action))).toEqual(['checks', 'preview']);
  });

  it('only cleans up when a pull request closes, merged or not', () => {
    expect(running(pull(16, 'closed'))).toEqual(['clean-up']);
    expect(running(pull(16, 'closed', 'refs/heads/master'))).toEqual(['clean-up']);
  });

  it('checks and publishes a push to master', () => {
    expect(running(push('a'))).toEqual(['checks', 'publish']);
  });

  it('stops a preview that is on its way when its pull request is merged', () => {
    const merged = pull(16, 'closed', 'refs/heads/master');
    expect(group(merged)).toBe(group(pull(16, 'synchronize')));
    expect(replaces(merged)).toBe(true);
  });

  it('lets the clean-up of two merges and every push to master finish', () => {
    const groups = [pull(16, 'closed', 'refs/heads/master'), pull(17, 'closed', 'refs/heads/master'), push('a'), push('b')].map(group);
    expect(new Set(groups).size).toBe(4);
    expect(replaces(push('a'))).toBe(false);
  });

  it.each(['preview', 'clean-up'])('only warns in the job %s when there are no secrets', (job) => {
    expect(runningSteps(job, false)).toEqual([expect.stringContaining('::warning::')]);
    expect(runningSteps(job, true)).not.toContainEqual(expect.stringContaining('::warning::'));
  });

  it('gives the Cloudflare token only to steps that call wrangler, and never runs code from a pull request there', () => {
    const steps = [...jobs.keys()].flatMap(stepsOf).filter((step) => step.includes('secrets.CLOUDFLARE_API_TOKEN }}'));
    expect(steps.map((step) => /npx --yes "\$WRANGLER" \w+/.exec(step)?.[0])).toEqual(['deploy', 'deploy', 'delete'].map((command) => `npx --yes "$WRANGLER" ${command}`));
    for (const name of ['preview', 'clean-up']) {
      expect(jobs.get(name)).not.toMatch(/\bnpm\b/);
      expect(jobs.get(name)?.match(/actions\/checkout@/g)).toHaveLength(1);
      expect(jobs.get(name)).toContain('          ref: master\n          sparse-checkout: .nvmrc\n          sparse-checkout-cone-mode: false\n');
    }
  });
});

const env = { NUMBER: '16', COMMIT: 'b', WORKER: 'gravelheart-pr-16' };
const says = (line: object): string => `echo '${JSON.stringify(line)}' >> "$WRANGLER_OUTPUT_FILE_PATH"`;

describe('publishing a preview', () => {
  const published = 'uploaded with --yes wrangler deploy --name gravelheart-pr-16 --assets site --compatibility-date 2026-12-27';
  // Wrangler names the Worker's address without https://.
  const deployed = says({ type: 'deploy', worker_name: 'gravelheart-pr-16', targets: ['gravelheart-pr-16.someone.workers.dev'] });

  /** `answer` is what GitHub says about the pull request, and `upload` what wrangler does. */
  function preview(answer: string, upload = deployed): { ok: boolean; published: boolean; output: string } {
    const { ok, log, output } = run(scriptWith('deploy --name'), `
      gh() { [ "$1 $2 $3" = "api repos/owner/game/pulls/16 --jq" ] || return 9; ${answer}; }
      npx() { echo "uploaded with $*"; ${upload}; }`, env);
    return { ok, published: log.split('\n').includes(published), output };
  }

  it('publishes the newest commit and gives the address under the published game', () => {
    expect(preview('echo open b')).toEqual({ ok: true, published: true, output: 'address=https://gravelheart.someone.workers.dev/16/\n' });
  });

  it.each([['an older commit', 'echo open c'], ['a closed pull request', 'echo closed b']])('does not publish %s', (_, answer) => {
    expect(preview(answer)).toEqual({ ok: true, published: false, output: '' });
  });

  it('fails without publishing when GitHub does not answer', () => {
    expect(preview('return 1')).toEqual({ ok: false, published: false, output: '' });
  });

  it.each([['wrangler fails', `${deployed}; return 1`], ['wrangler does not say where', says({ type: 'deploy', targets: [] })]])(
    'fails and gives no address when %s', (_, upload) => {
      expect(preview('echo open b', upload)).toEqual({ ok: false, published: true, output: '' });
    },
  );

  it('keeps one comment with the address and the commit', () => {
    const { ok, log } = run(scriptWith('--create-if-none'), 'gh() { echo "$*"; }', { ...env, ADDRESS: 'https://example.test/16/' });
    expect(ok).toBe(true);
    expect(log).toMatch(/^pr comment 16 --repo owner\/game --edit-last --create-if-none --body Play this pull request: https:\/\/example\.test\/16\/\n\nThis is commit b\. /);
  });
});

describe('cleaning up', () => {
  const clean = (npx: string): Result => run(scriptWith('delete --name'), `npx() { echo "ran $*"; ${npx}; }`, env);
  const comment = (gh: string): Result => run(scriptWith('is deleted'), `gh() { echo "ran $*"; ${gh}; }`, env);

  it('deletes the Worker of the pull request', () => {
    const { ok, log } = clean('return 0');
    expect([ok, log]).toEqual([true, 'ran --yes wrangler delete --name gravelheart-pr-16 --force\n']);
  });

  it.each([10007, 10090])('passes when Cloudflare says with code %i that there is no such Worker', (code) => {
    expect(clean(`${says({ type: 'command-failed', version: 1, code, message: 'no' })}; return 1`).ok).toBe(true);
  });

  it.each([
    ['Cloudflare refuses', `${says({ type: 'command-failed', version: 1, code: 10000, message: 'no' })}; return 1`],
    ['wrangler does not start', 'return 1'],
  ])('fails when %s', (_, npx) => {
    expect(clean(npx).ok).toBe(false);
  });

  it('says so in the same comment, and adds none to a pull request without one', () => {
    const { ok, output } = run(scriptWith('is deleted'), 'gh() { echo "$*" >> "$GITHUB_OUTPUT"; }', env);
    expect(ok).toBe(true);
    expect(output).toMatch(/^pr comment 16 --repo owner\/game --edit-last --body The preview of this pull request is deleted/);
    expect(comment('echo "no comments found for current user" >&2; return 1').ok).toBe(true);
  });

  it('fails when the comment still promises a preview', () => {
    expect(comment('echo "HTTP 502" >&2; return 1').ok).toBe(false);
  });
});
