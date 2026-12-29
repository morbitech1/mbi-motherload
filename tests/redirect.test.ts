import { expect, it } from 'vitest';
import worker from '../worker/main';
import config from '../wrangler.jsonc?raw';

const open = async (path: string, host = 'gravelheart.someone.workers.dev'): Promise<Response> => worker.fetch(new Request(`https://${host}${path}`), { FEEDBACK_REPO: 'owner/game' });

it.each([['/17', 17], ['/17/', 17], ['/17/?from=chat', 17], ['/8', 8], ['/123456789', 123456789]])('leads %s to the preview of pull request %i', async (path, number) => {
  const response = await open(path);
  // A browser keeps a permanent redirect, so it would still leave after a change here.
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe(`https://pr-${number}-gravelheart.someone.workers.dev/`);
});

it.each(['gravelheart.example.com', 'workers.dev.example.com', 'my-workers.dev'])('leads to the preview below a domain of your own: %s', async (host) => {
  expect((await open('/17', host)).headers.get('location')).toBe(`https://pr-17.${host}/`);
});

it.each(['/shop', '/assets/old.js', '/17x', '/17/assets/old.js', '/x/17', '/-17', '/1.7', '/0', '/017', '//17', '/1234567890', `/${'9'.repeat(200)}`])(
  'answers %s with an empty 404, as Cloudflare does for a file that is not there', async (path) => {
    const response = await open(path);
    expect([response.status, await response.text()]).toEqual([404, '']);
  },
);

// With other settings, such as "run_worker_first", the script could get between the players and the game.
it('runs only behind the files of the published game', () => {
  expect(JSON.parse(config.replace(/^\s*\/\/.*$/gm, ''))).toEqual({
    name: 'gravelheart',
    compatibility_date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    assets: { directory: './dist' },
    main: './worker/main.ts',
    // Only the name of the repository. The token never goes into a file.
    vars: { FEEDBACK_REPO: expect.stringMatching(/^[\w-]+\/[\w-]+$/) },
    preview_urls: true,
  });
});
