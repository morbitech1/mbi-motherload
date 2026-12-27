import { expect, it } from 'vitest';
import redirect from '../worker/redirect';
import config from '../wrangler.jsonc?raw';

const open = (path: string, host = 'gravelheart.someone.workers.dev'): Response => redirect.fetch(new Request(`https://${host}${path}`));

it.each([['/17', 17], ['/17/', 17], ['/17/?from=chat', 17], ['/8', 8], ['/123456789', 123456789]])('leads %s to the preview of pull request %i', (path, number) => {
  const response = open(path);
  // A browser keeps a permanent redirect, so it would still leave after a change here.
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe(`https://pr-${number}-gravelheart.someone.workers.dev/`);
});

it.each(['gravelheart.example.com', 'workers.dev.example.com', 'my-workers.dev'])('leads to the preview below a domain of your own: %s', (host) => {
  expect(open('/17', host).headers.get('location')).toBe(`https://pr-17.${host}/`);
});

it.each(['/shop', '/assets/old.js', '/17x', '/17/assets/old.js', '/x/17', '/-17', '/1.7', '/0', '/017', '//17', '/1234567890', `/${'9'.repeat(200)}`])(
  'answers %s with an empty 404, as Cloudflare does for a file that is not there', async (path) => {
    const response = open(path);
    expect([response.status, await response.text()]).toEqual([404, '']);
  },
);

// With other settings, such as "run_worker_first", the script could get between the players and the game.
it('runs only behind the files of the published game', () => {
  expect(JSON.parse(config.replace(/^\s*\/\/.*$/gm, ''))).toEqual({
    name: 'gravelheart',
    compatibility_date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    assets: { directory: './dist' },
    main: './worker/redirect.ts',
    preview_urls: true,
  });
});
