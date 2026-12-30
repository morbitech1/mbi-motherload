import { base64ToBytes, bytesToBase64 } from '../util';

/** Goes up when an older game could no longer read the content. */
const VERSION = 1;

/**
 * No real secret, because anyone can read it in the code. It only keeps people from changing a save by hand.
 * It has to stay the same everywhere and forever, or no save that is out there opens anymore.
 */
const KEY = 'Tallow & Finch, claims office: one rig, one driller, one signature.';

export type SealFault =
  /** The browser does not sign anything on a page that came over plain http. */
  | 'insecure'
  | 'foreign'
  | 'damaged'
  | 'newer';

export type Unsealed =
  | { readonly kind: 'open'; readonly content: unknown }
  | { readonly kind: 'refused'; readonly fault: SealFault };

export const canSeal = (): boolean => crypto.subtle !== undefined;

/** Base64 that an address can hold. */
const toText = (bytes: Uint8Array): string => bytesToBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const toBytes = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(base64ToBytes(text.replaceAll('-', '+').replaceAll('_', '/')));

const pass = (body: BodyInit, through: CompressionStream | DecompressionStream): Response =>
  new Response(new Response(body).body?.pipeThrough(through));

const SLICE = 4_096;

/**
 * Hands out bytes in slices, with a pause before each. Cloudflare's runtime unpacks all that it has before anybody reads
 * the first of it, so only the pause lets a reader stop in time.
 */
function inSlices(bytes: Uint8Array<ArrayBuffer>): ReadableStream<Uint8Array<ArrayBuffer>> {
  let at = 0;
  return new ReadableStream({
    async pull(flow) {
      await new Promise((done) => { setTimeout(done); });
      if (at < bytes.length) flow.enqueue(bytes.subarray(at, at += SLICE));
      else flow.close();
    },
  });
}

/** The text of a stream, or null if it has more characters than `most`. It stops reading then. */
export async function readText(body: ReadableStream<BufferSource> | null, most: number): Promise<string | null> {
  const reader = body?.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  for (let part = await reader?.read(); part?.value !== undefined; part = await reader?.read()) {
    text += part.value;
    if (text.length > most) {
      await reader?.cancel();
      return null;
    }
  }
  return text;
}

export async function sign(text: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toText(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text))));
}

/** Turns anything JSON can hold into one line that nobody can read or change, for a file, a message, or a link. */
export async function seal(content: unknown): Promise<string> {
  const packed = await pass(JSON.stringify(content), new CompressionStream('deflate-raw')).arrayBuffer();
  const signed = `GH${VERSION}.${toText(new Uint8Array(packed))}`;
  return `${signed}.${await sign(signed)}`;
}

/**
 * Opens a sealed text, also in a link or among other words, and one that a message has broken into lines. What is around
 * it does not matter: its start and the length of its signature say where it begins and ends. If there are more, it takes the last,
 * and it opens none if the last one is cut off, because the one before it can be an old save.
 * Anyone can seal a short text that unpacks to a thousand times its length. With `most`, content of more characters counts as damaged.
 */
export async function unseal(text: string, most?: number): Promise<Unsealed> {
  if (!canSeal()) return { kind: 'refused', fault: 'insecure' };
  const line = text.replace(/\s+/g, '');
  const [, signed = '', version, packed = '', signature, after = ''] = /^.*(GH(\d+)\.([\w-]+))\.([\w-]{43})(.*)$/.exec(line) ?? [];
  if (version === undefined) return { kind: 'refused', fault: /GH\d+\./.test(line) ? 'damaged' : 'foreign' };
  if (/GH\d+\.[\w-]{20}/.test(after)) return { kind: 'refused', fault: 'damaged' };
  // It compares the texts, because the last letter of a signature has bits that its bytes do not show.
  if (await sign(signed) !== signature) return { kind: 'refused', fault: 'damaged' };
  if (Number(version) > VERSION) return { kind: 'refused', fault: 'newer' };
  try {
    const bytes = toBytes(packed);
    const unpacked = pass(most === undefined ? bytes : inSlices(bytes), new DecompressionStream('deflate-raw'));
    // An empty text is no JSON, so a text over the limit ends below as well.
    return { kind: 'open', content: most === undefined ? await unpacked.json() : JSON.parse(await readText(unpacked.body, most) ?? '') };
  } catch {
    return { kind: 'refused', fault: 'damaged' };
  }
}
