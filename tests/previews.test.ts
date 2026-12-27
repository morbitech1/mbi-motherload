import { describe, expect, it } from 'vitest';
import readme from '../README.md?raw';
import { evaluate, jobsFor, merged, pull, push, runJob, source, workflow, type Run } from './workflow';

const group = (github: Run): string => evaluate(workflow.concurrency['group'] ?? '', { github });
const stopsOthers = (github: Run): string => evaluate(workflow.concurrency['cancel-in-progress'] ?? '', { github });
const allSteps = Object.values(workflow.jobs).flatMap((job) => job.steps);

/** Every text in the workflow that names a secret, with the way to it. A step that calls wrangler is named "wrangler". */
function secretsIn(value: unknown, way: string): string[] {
  if (typeof value === 'string') return /\$\{\{[^}]*secrets/i.test(value) ? [`${way}: ${value}`] : [];
  return Object.entries(value ?? {}).flatMap(([key, inner]) =>
    secretsIn(inner, `${way}.${typeof inner === 'object' && String(inner?.run).includes('"$WRANGLER"') ? 'wrangler' : key}`));
}

describe('the workflow', () => {
  it('starts for new commits, and when a pull request opens or closes', () => {
    expect(workflow.on).toEqual({ pull_request: { types: ['opened', 'reopened', 'synchronize', 'closed'] }, push: { branches: ['master'] } });
  });

  it.each(['opened', 'reopened', 'synchronize'])('checks and previews a pull request that is %s', (action) => {
    expect(jobsFor(pull(16, action))).toEqual(['checks', 'preview']);
  });

  it('only cleans up when a pull request closes, merged or not', () => {
    expect(jobsFor(pull(16, 'closed'))).toEqual(['clean-up']);
    expect(jobsFor(merged(16))).toEqual(['clean-up']);
  });

  it('checks and publishes a push to master', () => {
    expect(jobsFor(push('a'))).toEqual(['checks', 'publish']);
  });

  it('stops a preview that is on its way when its pull request is merged', () => {
    expect(group(merged(16))).toBe(group(pull(16, 'synchronize')));
    expect(stopsOthers(merged(16))).toBe('true');
  });

  it('lets the clean-up of two merges and every push to master finish', () => {
    expect(new Set([merged(16), merged(17), push('a'), push('b')].map(group)).size).toBe(4);
    expect(stopsOthers(push('a'))).toBe('false');
  });

  it('does not let an old job that runs again stop the newest one', () => {
    expect(stopsOthers({ ...pull(16, 'synchronize'), run_attempt: '2' })).toBe('false');
  });
});

describe('the rights in the workflow', () => {
  it('gives the Cloudflare token only to the steps that call it, and to no code from a pull request', () => {
    expect(secretsIn(workflow, 'workflow')).toEqual(['publish', 'preview', 'clean-up'].flatMap((job) => [
      `workflow.jobs.${job}.env.CLOUDFLARE_ACCOUNT_ID: \${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`,
      `workflow.jobs.${job}.env.READY: \${{ secrets.CLOUDFLARE_API_TOKEN != '' && secrets.CLOUDFLARE_ACCOUNT_ID != '' }}`,
      `workflow.jobs.${job}.steps.wrangler.env.CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}`,
    ]));
  });

  it('lets only the two jobs with a comment write, and only to pull requests', () => {
    expect(workflow.permissions).toEqual({});
    expect(Object.fromEntries(Object.entries(workflow.jobs).map(([name, job]) => [name, job.permissions]))).toEqual({
      checks: { contents: 'read' },
      publish: { contents: 'read' },
      preview: { contents: 'read', 'pull-requests': 'write' },
      'clean-up': { contents: 'read', 'pull-requests': 'write' },
    });
  });

  it('pins every action from GitHub itself to one commit, and names its version', () => {
    const lines = source.split(/\r?\n/).filter((line) => /\buses:/.test(line));
    expect(lines).toHaveLength(allSteps.filter((step) => step.uses !== undefined).length);
    for (const line of lines) expect(line).toMatch(/^ {6}- uses: actions\/[a-z-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });

  it('puts no text from GitHub into a script', () => {
    expect(allSteps.filter((step) => step.run?.includes('${{'))).toEqual([]);
  });
});

const says = (line: object): string => `echo '${JSON.stringify(line)}' >> "$WRANGLER_OUTPUT_FILE_PATH"`;
const fails = (code?: number): string => `${says({ type: 'command-failed', version: 1, code, message: 'A request to the Cloudflare API failed.' })}; return 1`;
/** What wrangler prints when Cloudflare refuses. The first comes from a real run, and its file had no code. */
const refusals: [reason: string, npx: string][] = [
  ['No access to the specified resource', `echo "  No access to the specified resource." >&2; ${fails()}`],
  ['Authentication error [code: 10000]', `echo "  Authentication error [code: 10000]" >&2; ${fails(10000)}`],
];
const advice = "Check that the token comes from the template 'Edit Cloudflare Workers', covers this account, and has not expired. See step 4 of 'Publish the game' in the README.";
const errors = (log: string): string[] => log.split('\n').filter((line) => line.startsWith('::error::'));

const onlyNodeVersion = [
  ['actions/checkout', { ref: 'master', 'sparse-checkout': '.nvmrc', 'sparse-checkout-cone-mode': 'false', 'persist-credentials': 'false' }],
  ['actions/setup-node', { 'node-version-file': '.nvmrc' }],
];

describe('the built files', () => {
  const check = (github: Run, npm = ':'): ReturnType<typeof runJob> => runJob('checks', github, `npm() { ${npm}; }; npx() { :; }`);
  const files = { name: 'game', path: 'dist', 'if-no-files-found': 'error', 'retention-days': '7', overwrite: 'true' };

  it('go from the checks to the preview', () => {
    expect(check(pull(16, 'opened')).actions.at(-1)).toEqual(['actions/upload-artifact', files]);
    expect(preview('echo open b').actions).toEqual([...onlyNodeVersion, ['actions/download-artifact', { name: files.name, path: 'site' }]]);
  });

  it.each([['of a push', push('a'), ':'], ['when a test fails', pull(16, 'opened'), '[ "$1" != test ]']])('are not handed over %s', (_, github, npm) => {
    expect(check(github, npm).actions.map(([action]) => action)).toEqual(['actions/checkout', 'actions/setup-node']);
  });
});

const address = 'https://pr-16-gravelheart.someone.workers.dev';
const published = says({ type: 'preview', version: 1, worker_name: 'gravelheart', preview_name: 'pr-16', preview_urls: [address], deployment_urls: ['https://abc-gravelheart.someone.workers.dev'] });

/** `answer` is what GitHub says about the pull request, and `npx` what wrangler does. */
function preview(answer: string, npx = published, token?: string): ReturnType<typeof runJob> & { uploads: string[]; comments: string[] } {
  const result = runJob('preview', pull(16, 'synchronize'), `
    gh() {
      case "$*" in
        "api repos/owner/game/pulls/16 --jq .state + \\" \\" + .head.sha") ${answer} ;;
        "pr comment 16 --repo owner/game --edit-last --create-if-none --body "*) echo "comment: \${!#}" ;;
        *) return 9 ;;
      esac
    }
    npx() { echo "npx $* with $(<wrangler.json)"; ${npx}; }`, token);
  const lines = result.log.split('\n');
  return { ...result, uploads: lines.filter((line) => line.startsWith('npx ')), comments: lines.filter((line) => line.startsWith('comment: ')) };
}

describe('publishing a preview', () => {
  const upload = 'npx --yes wrangler@4.177.0 preview --name pr-16 --tag b --message Pull request 16 with '
    + '{ "name": "gravelheart", "compatibility_date": "2026-12-27", "assets": { "directory": "site" }, "previews": {} }';

  it('publishes the newest commit inside the Worker of the game, and keeps one comment with the address and the commit', () => {
    const { ok, uploads, comments, log } = preview('echo open b');
    expect({ ok, uploads, comments }).toEqual({ ok: true, uploads: [upload], comments: [`comment: Play this pull request: ${address}`] });
    expect(log).toContain('\nThis is commit b. ');
  });

  it.each([['an older commit', 'echo open c'], ['a closed pull request', 'echo closed b']])('does not publish %s', (_, answer) => {
    expect(preview(answer)).toMatchObject({ ok: true, uploads: [], comments: [] });
  });

  it('fails without publishing when GitHub does not answer', () => {
    expect(preview('return 1')).toMatchObject({ ok: false, uploads: [], comments: [] });
  });

  it('fails without a comment when wrangler fails', () => {
    expect(preview('echo open b', `${published}; return 1`)).toMatchObject({ ok: false, uploads: [upload], comments: [] });
    expect(errors(preview('echo open b', fails(10013)).log)).toEqual([]);
  });

  it.each([['an empty list', []], ['no list', undefined]])('says how to turn addresses on when the preview has none: %s', (_, urls) => {
    const { ok, comments, log } = preview('echo open b', says({ type: 'preview', preview_urls: urls, deployment_urls: urls }));
    expect({ ok, comments }).toEqual({ ok: false, comments: [] });
    expect(errors(log)).toEqual([expect.stringContaining('open the Worker gravelheart, then Domains, and turn on Preview under Worker URL')]);
  });

  it.each(refusals)('ends with what Cloudflare said and what to do: %s', (reason, npx) => {
    const { ok, log, comments } = preview('echo open b', npx);
    expect({ ok, comments }).toEqual({ ok: false, comments: [] });
    expect(errors(log)).toEqual([log.trimEnd().split('\n').at(-1)]);
    expect(errors(log)).toEqual([`::error::Cloudflare refused the preview: ${reason}. ${advice}`]);
  });

  it('only warns without the secrets', () => {
    const { ok, log, actions } = preview('echo open b', published, '');
    expect([ok, actions]).toEqual([true, []]);
    expect(log).toMatch(/^::warning::[^\n]+\n$/);
  });
});

describe('cleaning up', () => {
  /** `answer` is the state GitHub gives, `npx` what wrangler does, and `edit` what happens to the comment. */
  function clean({ answer = 'echo closed', npx = ':', edit = ':', github = merged(16), token }: { answer?: string; npx?: string; edit?: string; github?: Run; token?: string } = {}):
  ReturnType<typeof runJob> & { deleted: string[]; comments: string[] } {
    // The script reads what gh says, so the stand-in notes the comment past it.
    const result = runJob('clean-up', github, `
      exec 3>&1
      gh() {
        case "$*" in
          "api repos/owner/game/pulls/16 --jq .state") ${answer} ;;
          "pr comment 16 --repo owner/game --edit-last --body "*) echo "comment: \${!#}" >&3; ${edit} ;;
          *) return 9 ;;
        esac
      }
      npx() { echo "npx $*"; ${npx}; }`, token);
    const lines = result.log.split('\n');
    return { ...result, deleted: lines.filter((line) => line.startsWith('npx ')), comments: lines.filter((line) => line.startsWith('comment: ')) };
  }
  const comment = 'comment: The preview of this pull request is deleted, because the pull request is closed.';
  const command = 'npx --yes wrangler@4.177.0 preview delete --worker-name gravelheart --name pr-16 --skip-confirmation';

  it.each([['merged', merged(16)], ['closed', pull(16, 'closed')]])('deletes the preview of a pull request that was %s, and says so in the same comment', (_, github) => {
    expect(clean({ github })).toMatchObject({ ok: true, deleted: [command], comments: [comment], actions: onlyNodeVersion });
  });

  it.each([['is open again', 'echo open', true], ['cannot be looked up', 'return 1', false]])('deletes nothing when the pull request %s', (_, answer, ok) => {
    expect(clean({ answer })).toMatchObject({ ok, deleted: [], comments: [] });
  });

  it.each(['', 'pr-', 'pr-16x', 'my-pr-16', 'gravelheart'])('refuses to delete a preview named "%s"', (name) => {
    const job = workflow.jobs['clean-up'];
    const real = job?.env?.['PREVIEW'] ?? '';
    Object.assign(job?.env ?? {}, { PREVIEW: name });
    try {
      const { ok, deleted, comments, log } = clean();
      expect({ ok, deleted, comments }).toEqual({ ok: false, deleted: [], comments: [] });
      expect(errors(log)).toEqual([`::error::Nothing deleted, because this is not the name of a preview: ${name}`]);
    } finally {
      Object.assign(job?.env ?? {}, { PREVIEW: real });
    }
  });

  it('passes when there is no such preview, for example the second time', () => {
    expect(clean({ npx: fails(10025) })).toMatchObject({ ok: true, comments: [comment] });
  });

  it.each([['Cloudflare has another problem', fails(10007)], ['wrangler does not start', 'return 1']])('fails when %s', (_, npx) => {
    const { ok, comments, log } = clean({ npx });
    expect({ ok, comments, errors: errors(log) }).toEqual({ ok: false, comments: [], errors: [] });
  });

  it.each(refusals)('ends with what Cloudflare said and what to do: %s', (reason, npx) => {
    const { ok, log, comments } = clean({ npx });
    expect({ ok, comments }).toEqual({ ok: false, comments: [] });
    expect(errors(log)).toEqual([log.trimEnd().split('\n').at(-1)]);
    expect(errors(log)).toEqual([`::error::Cloudflare refused to delete the preview: ${reason}. ${advice}`]);
  });

  it('adds no comment to a pull request without one, but fails when the comment still promises a preview', () => {
    expect(clean({ edit: 'echo "no comments found for current user" >&2; return 1' }).ok).toBe(true);
    expect(clean({ edit: 'echo "HTTP 502" >&2; return 1' }).ok).toBe(false);
  });

  it('only warns without the secrets', () => {
    const { ok, log, actions } = clean({ token: '' });
    expect([ok, actions]).toEqual([true, []]);
    expect(log).toMatch(/^::warning::[^\n]+\n$/);
  });
});

it('has the template in the README where the errors point to', () => {
  const section = readme.split(/^## /m).find((part) => part.startsWith('Publish the game')) ?? '';
  expect(section.slice(section.indexOf('\n4. '), section.indexOf('\n5. '))).toContain('**Edit Cloudflare Workers**');
});
