import { afterEach, expect, it, vi } from 'vitest';
import { build } from 'vite';

afterEach(() => { vi.unstubAllEnvs(); });

/** Builds the game for a commit, and says which commit the page names and which files there are. */
async function buildFor(commit: string): Promise<{ named: string | undefined; files: string[] }> {
  vi.stubEnv('VITE_COMMIT', commit);
  const result = await build({ root: `${import.meta.dirname}/..`, logLevel: 'silent', build: { write: false } });
  if (!('output' in result)) throw new Error('the build has another form');
  const page = result.output.find(({ fileName }) => fileName === 'index.html');
  const html = page?.type === 'asset' ? String(page.source) : '';
  return { named: /<meta name="commit" content="([^"]*)"/.exec(html)?.[1], files: result.output.map(({ fileName }) => fileName).sort() };
}

it('names its commit in the page only, so a commit without a change to the game leaves every other file as it was', async () => {
  const [first, second] = [await buildFor('a'.repeat(40)), await buildFor('b'.repeat(40))];
  expect([first.named, second.named]).toEqual(['a'.repeat(40), 'b'.repeat(40)]);
  expect(first.files).toEqual(second.files);
  expect(first.files).toHaveLength(3);
});
