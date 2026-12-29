import { describe, expect, it } from 'vitest';
import readme from '../README.md?raw';
import config from '../wrangler.jsonc?raw';
import { evaluate, jobsFor, merged, pull, push, runJob, source, workflow, type Run, type Step } from './workflow';

const group = (github: Run): string => evaluate(workflow.concurrency['group'] ?? '', { github });
const stopsOthers = (github: Run): string => evaluate(workflow.concurrency['cancel-in-progress'] ?? '', { github });
const allSteps = Object.values(workflow.jobs).flatMap((job) => job.steps);

/** A short name for a step with a known task. Any other script is its own name. */
function nameOf({ uses, run = '' }: Step): string {
  if (uses !== undefined) return uses.replace(/@.*/, '');
  if (/^echo "::warning::[^"$`]+"$/.test(run)) return 'warning';
  if (/^(said=\$\()?gh pr comment /.test(run)) return 'comment';
  return run.includes('"$WRANGLER"') ? 'wrangler' : run;
}

/** Every text in the workflow that can hold a secret or the token of GitHub, with the way to it. */
function secretsIn(value: unknown, way: string): string[] {
  if (typeof value === 'string') return /\$\{\{[^}]*(secrets|token|tojson)/i.test(value) ? [`${way}: ${value}`] : [];
  if (Array.isArray(value)) return value.flatMap((step: Step) => secretsIn(step, `${way}.${nameOf(step)}`));
  return Object.entries(value ?? {}).flatMap(([key, inner]) => secretsIn(inner, `${way}.${key}`));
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
  it('gives each token only to the steps that need it, and to no code from a pull request', () => {
    expect(secretsIn(workflow, 'workflow')).toEqual(['publish', 'preview', 'clean-up'].flatMap((job) => [
      `workflow.jobs.${job}.env.CLOUDFLARE_ACCOUNT_ID: \${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`,
      `workflow.jobs.${job}.env.READY: \${{ secrets.CLOUDFLARE_API_TOKEN != '' && secrets.CLOUDFLARE_ACCOUNT_ID != '' }}`,
      `workflow.jobs.${job}.steps.wrangler.env.GH_TOKEN: \${{ github.token }}`,
      `workflow.jobs.${job}.steps.wrangler.env.CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}`,
      ...(job === 'publish' ? [] : [`workflow.jobs.${job}.steps.comment.env.GH_TOKEN: \${{ github.token }}`]),
    ]));
    // Without this setting, the checkout leaves the token of GitHub in a file.
    for (const step of allSteps) if (nameOf(step) === 'actions/checkout') expect(step.with?.['persist-credentials']).toBe('false');
  });

  it('has no other steps in the jobs for previews, such as one that runs a file from the build', () => {
    const node = ['warning', 'actions/checkout', 'actions/setup-node'];
    expect(workflow.jobs['preview']?.steps.map(nameOf)).toEqual([...node, 'actions/download-artifact', 'wrangler', 'comment']);
    expect(workflow.jobs['clean-up']?.steps.map(nameOf)).toEqual([...node, 'wrangler', 'comment']);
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
/** What wrangler prints when Cloudflare refuses the token, and the part that the error repeats. The first comes from a real run. */
const refusals = [
  ['  No access to the specified resource.', 'No access to the specified resource'],
  ['  Unable to authenticate request [code: 10001]', 'Unable to authenticate request'],
  ...['Invalid request headers [code: 6003]', 'Authentication failed (status: 400) [code: 9106]', 'Invalid access token [code: 9109]',
    'Authentication error [code: 10000]', 'Method not allowed for this authentication scheme [code: 10405]'].map((reason) => [`  ${reason}`, reason]),
];
const advice = "Check that the token comes from the template 'Edit Cloudflare Workers', covers this account, and has not expired. If in doubt, make a new one with steps 4 and 5 of 'Publish the game' in the README.";
/** Other ways to fail. The last one is a wrangler that does not even start. */
const failures = [
  ['  Some other problem [code: 10013]', fails(10013)],
  ['  This Worker does not exist on your account. [code: 10007]', fails(10007)],
  ['fetch failed', fails()],
  ['npm error network request failed', 'return 1'],
];
const later = "because wrangler or Cloudflare failed. The reason is in the log of this job, just above this message. It can pass by itself, so select 'Re-run failed jobs' later. If it fails again, check the two secrets with steps 3 to 5 of 'Publish the game' in the README.";
/** The end of a log, where the owner looks first: what wrangler printed, then the error. */
const end = (log: string): string[] => log.trimEnd().split('\n').slice(-2);
const errors = (log: string): string[] => log.split('\n').filter((line) => line.startsWith('::error::'));

const onlyNodeVersion = [
  ['actions/checkout', { ref: 'master', 'sparse-checkout': '.nvmrc', 'sparse-checkout-cone-mode': 'false', 'persist-credentials': 'false' }],
  ['actions/setup-node', { 'node-version-file': '.nvmrc' }],
];

describe('the checks', () => {
  it('run the tests on both processors, because one at a time takes too long', () => {
    const { log } = runJob('checks', push('a'), 'npm() { echo "npm $*"; }; npx() { :; }');
    expect(log).toContain('npm test -- --maxWorkers=100%');
  });
});

describe('the built files', () => {
  const check = (github: Run, npm = ':'): ReturnType<typeof runJob> => runJob('checks', github, `npm() { ${npm}; }; npx() { :; }`);
  const files = { name: 'game', path: 'dist', 'if-no-files-found': 'error', 'retention-days': '7', overwrite: 'true' };

  it('get enough time on a busy computer', ({ task }) => {
    expect(task.timeout).toBe(30_000);
  });

  it('go from the checks to the preview', () => {
    expect(check(pull(16, 'opened')).actions.at(-1)).toEqual(['actions/upload-artifact', files]);
    expect(preview('echo open b').actions).toEqual([...onlyNodeVersion, ['actions/download-artifact', { name: files.name, path: 'site' }]]);
  });

  // GitHub builds a pull request as it would be after the merge, and that commit is on no branch. Nobody could look it up later.
  it.each([['checks', pull(16, 'opened'), 'b'], ['checks', push('a'), 'a'], ['publish', push('a'), 'a']] as const)('of the job %s know the commit that a report has to name', (job, github, commit) => {
    const { log } = runJob(job, github, 'npm() { echo "npm $* for $VITE_COMMIT"; }; npx() { :; }; gh() { echo "$GITHUB_SHA"; }');
    expect(log.split('\n')).toContain(`npm run build for ${commit}`);
  });

  it.each([['of a push', push('a'), ':'], ['when a test fails', pull(16, 'opened'), '[ "$1" != test ]']])('are not handed over %s', (_, github, npm) => {
    expect(check(github, npm).actions.map(([action]) => action)).toEqual(['actions/checkout', 'actions/setup-node']);
  });
});

const address = 'https://pr-16-gravelheart.someone.workers.dev';
const publishedAt = (...urls: string[]): string =>
  says({ type: 'preview', version: 1, worker_name: 'gravelheart', preview_name: 'pr-16', preview_urls: urls, deployment_urls: ['https://abc-gravelheart.someone.workers.dev'] });
const published = publishedAt(address);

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
  // The published game and its previews run on the same version of Cloudflare.
  const date = /"compatibility_date": "(.+)"/.exec(config)?.[1];
  const upload = 'npx --yes wrangler@4.177.0 preview --name pr-16 --tag b --message Pull request 16 with '
    + `{ "name": "gravelheart", "compatibility_date": "${date}", "assets": { "directory": "site" }, "previews": {} }`;

  it('publishes the newest commit inside the Worker of the game, and keeps one comment with the address and the commit', () => {
    const { ok, uploads, comments, log } = preview('echo open b');
    expect({ ok, uploads, comments }).toEqual({ ok: true, uploads: [upload], comments: [`comment: Play this pull request: ${address}`] });
    expect(log).toContain('\nThis is commit b. ');
    expect(log).not.toMatch(/not found|No such file/);
  });

  const own = 'https://pr-16.gravelheart.example.com';
  it.each([[[address, own]], [[own, address]], [[own]]])('names only the address on your own domain if there is one: %j', (urls) => {
    expect(preview('echo open b', publishedAt(...urls))).toMatchObject({ ok: true, comments: [`comment: Play this pull request: ${own}`] });
  });

  it.each([['an older commit', 'echo open c'], ['a closed pull request', 'echo closed b']])('does not publish %s', (_, answer) => {
    expect(preview(answer)).toMatchObject({ ok: true, uploads: [], comments: [] });
  });

  it('fails without publishing when GitHub does not answer', () => {
    expect(preview('return 1')).toMatchObject({ ok: false, uploads: [], comments: [] });
  });

  it('fails without a comment when wrangler fails', () => {
    expect(preview('echo open b', `${published}; return 1`)).toMatchObject({ ok: false, uploads: [upload], comments: [] });
  });

  it.each([['an empty list', []], ['no list', undefined]])('says how to turn addresses on when the preview has none: %s', (_, urls) => {
    const { ok, comments, log } = preview('echo open b', `echo "Note: This Preview deployment has no active URLs."; ${says({ type: 'preview', preview_urls: urls, deployment_urls: urls })}`);
    expect({ ok, comments }).toEqual({ ok: false, comments: [] });
    expect(errors(log)).toEqual([expect.stringContaining('open the Worker gravelheart, then Domains, and turn on Preview under Worker URL')]);
  });

  it.each([['writes nothing', ':'], ['writes the address in another way', says({ type: 'preview', urls: [address] })]])('does not blame Cloudflare when wrangler %s', (_, npx) => {
    const { ok, comments, log } = preview('echo open b', npx);
    expect({ ok, comments }).toEqual({ ok: false, comments: [] });
    expect(errors(log)).toEqual([expect.stringMatching(/cannot read the address\. You do not need to change anything in Cloudflare\. .+ new wrangler version/)]);
  });

  it.each(refusals)('repeats what Cloudflare said and tells how to repair the token: %s', (said, reason) => {
    const { ok, log, comments } = preview('echo open b', `echo '${said}' >&2; ${fails()}`);
    expect({ ok, comments }).toEqual({ ok: false, comments: [] });
    expect(end(log)).toEqual([said, `::error::Cloudflare refused the preview: ${reason}. ${advice}`]);
  });

  it.each(failures)('says where the reason is and what to do after any other failure: %s', (said, npx) => {
    const { ok, log, comments } = preview('echo open b', `echo '${said}' >&2; ${npx}`);
    expect({ ok, comments }).toEqual({ ok: false, comments: [] });
    expect(end(log)).toEqual([said, `::error::No preview, ${later}`]);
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

  it.each(refusals)('repeats what Cloudflare said and tells how to repair the token: %s', (said, reason) => {
    const { ok, log, comments } = clean({ npx: `echo '${said}' >&2; ${fails()}` });
    expect({ ok, comments }).toEqual({ ok: false, comments: [] });
    expect(end(log)).toEqual([said, `::error::Cloudflare refused to delete the preview: ${reason}. ${advice}`]);
  });

  it.each(failures)('says where the reason is and what to do after any other failure: %s', (said, npx) => {
    const { ok, log, comments } = clean({ npx: `echo '${said}' >&2; ${npx}` });
    expect({ ok, comments }).toEqual({ ok: false, comments: [] });
    expect(end(log)).toEqual([said, `::error::The preview is not deleted, ${later}`]);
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

it('has the steps in the README that the errors point to', () => {
  const steps = readme.split(/^## /m).find((part) => part.startsWith('Publish the game'))?.split(/^\d\. /m) ?? [];
  expect(steps[3]).toContain('**Account ID**');
  expect(steps[4]).toContain('**Edit Cloudflare Workers**');
  expect(steps[5]).toMatch(/`CLOUDFLARE_API_TOKEN`.+`CLOUDFLARE_ACCOUNT_ID`/);
});
