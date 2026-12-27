import { afterEach, expect, it, vi } from 'vitest';
import router from '../worker/router';
import config from '../wrangler.jsonc?raw';

const base = 'https://gravelheart.someone.workers.dev';
const preview = 'https://gravelheart-pr-16.someone.workers.dev';

/** Opens a path. `answer` stands in for the preview. Also gives every request that the router sent on. */
async function open(path: string, answer = new Response('the game'), init?: RequestInit): Promise<{ response: Response; sent: Request[] }> {
  const sent: Request[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, options?: RequestInit) => {
    sent.push(new Request(input, options));
    return answer;
  });
  return { response: await router.fetch(new Request(base + path, init)), sent };
}

afterEach(() => vi.unstubAllGlobals());

// With other settings, such as "run_worker_first", the router could get between the players and the game.
// Without the flag, Cloudflare blocks requests to the other Workers of the account.
it('runs only behind the files of the published game, and may reach the previews', () => {
  expect(JSON.parse(config.replace(/^\s*\/\/.*$/gm, ''))).toEqual({
    name: 'gravelheart',
    compatibility_date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    compatibility_flags: ['global_fetch_strictly_public'],
    assets: { directory: './dist' },
    main: './worker/router.ts',
  });
});

it.each([
  ['/16/', `${preview}/16/`],
  ['/16/assets/index-abc.js', `${preview}/16/assets/index-abc.js`],
  ['/16/?seed=5&fast', `${preview}/16/?seed=5&fast`],
  ['/16/17/', `${preview}/16/17/`],
  ['/123456789/', 'https://gravelheart-pr-123456789.someone.workers.dev/123456789/'],
])('gets %s from the Worker of that pull request', async (path, address) => {
  const { response, sent } = await open(path);
  expect(sent.map((request) => request.url)).toEqual([address]);
  expect(await response.text()).toBe('the game');
});

it('passes on what the browser asked, and the answer to it', async () => {
  const unchanged = new Response(null, { status: 304, headers: { etag: '"a"' } });
  const { response, sent } = await open('/16/', unchanged, { method: 'HEAD', headers: { 'if-none-match': '"a"' } });
  expect(sent.map((request) => [request.method, request.headers.get('if-none-match')])).toEqual([['HEAD', '"a"']]);
  expect(response).toBe(unchanged);
});

it('lets the browser follow the redirect from /16 to /16/', async () => {
  const { response, sent } = await open('/16', new Response(null, { status: 307, headers: { location: '/16/' } }));
  expect(sent.map((request) => [request.url, request.redirect])).toEqual([[`${preview}/16`, 'manual']]);
  expect([response.status, response.headers.get('location')]).toEqual([307, '/16/']);
});

it.each(['/16', '/16/', '/16/?seed=5'])('says so when there is no preview at %s', async (path) => {
  const { response } = await open(path, new Response('error code: 1042', { status: 404 }));
  expect(response.status).toBe(404);
  expect(await response.text()).toMatch(/^There is no preview here\. Pull request 16 may be closed/);
});

it('does not say so when only a file of a preview is missing', async () => {
  const missing = new Response(null, { status: 404 });
  expect((await open('/16/assets/old.js', missing)).response).toBe(missing);
});

it.each(['/shop', '/16x', '/16x/', '/x/16/', '/-16/', '/1.6/', '/0/', '/016/', '//16/', '/1234567890/', `/${'9'.repeat(200)}/`])(
  'answers %s with a plain 404 and asks no other Worker', async (path) => {
    const { response, sent } = await open(path);
    expect([response.status, await response.text(), sent]).toEqual([404, 'Not found', []]);
  },
);
