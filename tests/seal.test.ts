import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canSeal, seal, sign, unseal } from '../src/sim/seal';
import { makeRng } from '../src/util';

const CONTENT = { cash: 4_321, note: 'Dig down.', list: [1, 2, 3] };
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Made once with the first version of the game that could do this. Every later version has to open it. */
const FROM_THE_START = 'GH1.q1ZKTizOULIyMTYy1FHKyy9JVbJScslMV0jJL8_TU9JRysksLlGyijbUMdIxjq0FAA.EZ3EDysoVBGHUqin5h6YBv46vnfnO961GhlCrwEAWM4';

afterEach(() => { vi.unstubAllGlobals(); });

describe('a sealed text', () => {
  it('opens as what went in, also as a link and with line breaks from a message', async () => {
    const text = await seal(CONTENT);
    for (const way of [text, `  ${text}\n`, text.replace(/(.{20})/g, '$1\r\n'), `https://example.com/game/?a=1#save=${text}`, `#save=${text}`]) {
      expect(await unseal(way), way).toEqual({ kind: 'open', content: CONTENT });
    }
  });

  const AROUND: readonly (readonly [name: string, wrap: (text: string) => string])[] = [
    ...['.', ')', '>', ',', '"', '%20', '&fbclid=IwAR0abc_-123', '?', '...', 'A', '=', '.AAAA', '\u200b', '\u2026'].map((more) => [`${more} after it`, (text: string) => text + more] as const),
    ...['A', '=', '.', '(', '<', '"', '\u200b'].map((more) => [`${more} before it`, (text: string) => more + text] as const),
    ['pointed brackets', (text) => `<https://example.com/#save=${text}>`],
    ['a link of Markdown', (text) => `[save](https://example.com/#save=${text})`],
    ['the = written as %3D', (text) => `https://example.com/#save%3D${text}`],
    ['words around it', (text) => `Here is my save: https://example.com/#save=${text} and it is a good one. GH and GH2.`],
    // A field of one line drops the line breaks of what somebody pastes.
    ['words that stick to it', (text) => `My save:${text}Sent from my phone`],
    ['line breaks and words', (text) => `My save:\n${text.replace(/(.{20})/g, '$1\n')}\nSent from my phone`],
    ['another save before it', (text) => `https://example.com/#save=${FROM_THE_START.replace('E', 'F')} https://example.com/#save=${text}`],
    ['a part of itself before it', (text) => text.slice(0, 20) + text],
    ['itself before it', (text) => text + text],
  ];

  it.each(AROUND)('opens with %s, because that is no part of it', async (_, wrap) => {
    const text = await seal({ ...CONTENT, noise: LETTERS });
    expect(await unseal(wrap(text))).toEqual({ kind: 'open', content: { ...CONTENT, noise: LETTERS } });
  });

  it.each(AROUND)('is still refused with %s, if it is cut off or changed itself', async (_, wrap) => {
    const text = await seal({ ...CONTENT, noise: LETTERS });
    const packed = text.indexOf('.') + 10;
    for (const spoiled of [
      text.slice(0, -1), text.slice(0, -10), text.slice(0, packed), text.slice(0, text.lastIndexOf('.')), text.slice(0, text.lastIndexOf('.') + 1),
      ...[packed, text.length - 10, text.length - 1].map((i) => text.slice(0, i) + (text[i] === 'A' ? 'B' : 'A') + text.slice(i + 1)),
    ]) expect(await unseal(wrap(spoiled)), spoiled).toEqual({ kind: 'refused', fault: 'damaged' });
  });

  it('opens only up to a length, for somebody who sets one', async () => {
    const [text, { length }] = [await seal(CONTENT), JSON.stringify(CONTENT)];
    expect(await unseal(text, length)).toEqual({ kind: 'open', content: CONTENT });
    expect(await unseal(text, length - 1)).toEqual({ kind: 'refused', fault: 'damaged' });
    const long = 'a'.repeat(1_000_000);
    expect(await unseal(await seal(long), 100_000)).toEqual({ kind: 'refused', fault: 'damaged' });
    expect(await unseal(await seal(long))).toEqual({ kind: 'open', content: long });
  });

  it('goes in slices to a reader with a limit, because the one of Cloudflare unpacks all that it has at once', async () => {
    const dice = makeRng(4);
    const text = await seal(Array.from({ length: 5_000 }, dice));
    const given: number[] = [];
    vi.stubGlobal('DecompressionStream', function () {
      const most = { highWaterMark: Infinity };
      return new TransformStream<Uint8Array, Uint8Array>({ transform(bytes, flow) { given.push(bytes.length); flow.enqueue(new Uint8Array(1_000_000).fill(65)); } }, most, most);
    });
    expect(text.length).toBeGreaterThan(40_000);
    expect(await unseal(text, 100_000)).toEqual({ kind: 'refused', fault: 'damaged' });
    await new Promise((done) => { setTimeout(done, 50); });
    expect(given).toEqual([4_096]);
  });

  it('is one line that an address can hold, and tells nobody what is in it', async () => {
    const text = await seal(CONTENT);
    expect(text).toMatch(/^GH1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    // A link that ends in one of these loses it in some messages.
    expect(text).toMatch(/[A-Za-z0-9]$/);
    const bytes = Buffer.from(text.split('.')[1] ?? '', 'base64url').toString('latin1');
    for (const word of ['cash', '4321', 'Dig down']) for (const shown of [text, bytes]) expect(shown).not.toContain(word);
  });

  it('from the first version still opens, so the key and the format are the same everywhere', async () => {
    expect(await unseal(FROM_THE_START)).toEqual({ kind: 'open', content: CONTENT });
  });
});

describe('a text that is refused', () => {
  const refused = (fault: string): object => ({ kind: 'refused', fault });

  it('has one changed letter, wherever it is', async () => {
    const text = await seal(CONTENT);
    // The last letter of each part has bits that its bytes do not show, so several letters mean the same there.
    const ends = [text.lastIndexOf('.') - 1, text.length - 1];
    for (let i = 0; i < text.length; i++) {
      for (const letter of ends.includes(i) ? LETTERS : text[i] === 'A' ? 'B' : 'A') {
        if (letter === text[i]) continue;
        const changed = text.slice(0, i) + letter + text.slice(i + 1);
        expect((await unseal(changed)).kind, `${letter} at ${i}`).toBe('refused');
      }
    }
    expect(await unseal(text.replace('GH1.', 'GH2.'))).toEqual(refused('damaged'));
  });

  it('is cut off, wherever', async () => {
    const text = await seal(CONTENT);
    for (let length = 0; length < text.length; length++) expect((await unseal(text.slice(0, length))).kind, `${length} letters`).toBe('refused');
    expect(await unseal(text.slice(0, -1))).toEqual(refused('damaged'));
    expect(await unseal(text.slice(0, 20))).toEqual(refused('damaged'));
  });

  it('is cut off after another one, which can be an old save', async () => {
    const [old, text] = [await seal(CONTENT), await seal({ ...CONTENT, noise: LETTERS })];
    for (const link of ['', 'https://example.com/#save=']) {
      for (const length of [text.length - 1, text.length - 43, text.lastIndexOf('.'), 24]) {
        expect(await unseal(`${link}${old} ${link}${text.slice(0, length)}`), `${link} ${length} letters`).toEqual(refused('damaged'));
      }
    }
  });

  it('has something added inside, wherever', async () => {
    const text = await seal(CONTENT);
    for (let i = 1; i < text.length; i++) {
      for (const more of ['A', '=', '.', '.AAAA', '%20', '\u200b']) {
        // One more of the same letter at the end of the signature leaves it as it was.
        if (more[0] !== text[i]) expect((await unseal(text.slice(0, i) + more + text.slice(i))).kind, `${more} at ${i}`).toBe('refused');
      }
    }
  });

  it('is signed with another key', async () => {
    const [head, packed, signature] = (await seal(CONTENT)).split('.');
    const by = (key: string): string => createHmac('sha256', key).update(`${head}.${packed}`).digest('base64url');
    expect(by('another key')).toHaveLength(signature?.length ?? 0);
    for (const key of ['another key', '', 'Tallow & Finch']) expect(await unseal(`${head}.${packed}.${by(key)}`)).toEqual(refused('damaged'));
  });

  it('has no signature, or is no save at all', async () => {
    const text = await seal(CONTENT);
    expect(await unseal(text.slice(0, text.lastIndexOf('.')))).toEqual(refused('damaged'));
    const dice = makeRng(5);
    const noise = Array.from({ length: 200 }, () => String.fromCharCode(...Array.from({ length: 1 + dice() * 300 }, () => 32 + dice() * 200)));
    for (const foreign of ['', ' ', 'hello', '{}', 'null', JSON.stringify(CONTENT), btoa(JSON.stringify(CONTENT)), 'a.b.c', '#save=', 'GH', 'GHOST', 'The boss GH1 is hard.', 'Look at GH and GHx.', ...noise]) {
      expect(await unseal(foreign), foreign).toEqual(refused('foreign'));
    }
  });

  it('is signed, but holds nothing to read', async () => {
    for (const packed of ['AAAA', 'A', (await seal(CONTENT)).split('.')[1]?.slice(0, -4)]) {
      const signed = `GH1.${packed}`;
      expect(await unseal(`${signed}.${await sign(signed)}`), signed).toEqual(refused('damaged'));
    }
  });

  it('comes from a newer version', async () => {
    const signed = (await seal(CONTENT)).replace('GH1.', 'GH2.').replace(/\.[^.]*$/, '');
    expect(await unseal(`${signed}.${await sign(signed)}`)).toEqual(refused('newer'));
  });

  it('is anything on a page that cannot check a signature', async () => {
    const text = await seal(CONTENT);
    vi.stubGlobal('crypto', { getRandomValues: () => {} });
    expect(canSeal()).toBe(false);
    expect(await unseal(text)).toEqual(refused('insecure'));
  });

  it('is never parsed before its signature is checked', async () => {
    const changed = `${(await seal(CONTENT)).slice(0, -1)}_`;
    const parse = vi.spyOn(JSON, 'parse');
    const open = vi.fn(DecompressionStream);
    vi.stubGlobal('DecompressionStream', open);
    await unseal(changed);
    expect(parse).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    parse.mockRestore();
  });
});
