import { issueOf, parseReport, type Issue } from '../src/sim/report';
import { readText, unseal } from '../src/sim/seal';
import { previewHost } from './redirect';

export interface FeedbackEnv {
  /** The repository that gets the issues, as "owner/name". */
  readonly FEEDBACK_REPO: string;
  /** A secret that the owner adds in the dashboard. Without it, the game offers to copy the report. */
  readonly FEEDBACK_TOKEN?: string;
}

/** Twice as many as the largest report has, with a whole world explored and 300 runs lost. This holds for the sealed text and for what is in it. */
const MOST_CHARACTERS = 70_000;
const MOST_A_DAY = 50;
const DAY = 24 * 60 * 60 * 1000;
/** For so long, the Worker remembers that a day is full. Not longer, because the owner can delete issues. */
const REMEMBERS = 5 * 60 * 1000;
/** For each of the two questions to GitHub. The page waits 15 seconds, and must not give up on a report that still arrives. */
const PATIENCE = 6_000;

/** Whether a page at this address is the game that this Worker belongs to, or a preview of it. */
function isOurs(origin: string, { protocol, host }: URL): boolean {
  const number = /^https?:\/\/pr-([1-9]\d{0,8})[-.]/.exec(origin)?.[1];
  return origin === `${protocol}//${host}` || (number !== undefined && origin === `${protocol}//${previewHost(number, host)}`);
}

/** Asks GitHub about the issues of the repository. */
const ask = ({ FEEDBACK_REPO, FEEDBACK_TOKEN }: FeedbackEnv, query: string, issue?: Issue): Promise<Response> =>
  fetch(`https://api.github.com/repos/${FEEDBACK_REPO}/issues${query}`, {
    method: issue ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${FEEDBACK_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10',
      // GitHub answers nobody without a name.
      'User-Agent': 'gravelheart',
    },
    body: issue ? JSON.stringify(issue) : null,
    signal: AbortSignal.timeout(PATIENCE),
  });

/** Until when nobody has to ask GitHub, because the day was full. Each copy of the Worker has its own. */
let fullUntil = 0;

/**
 * Creates the issue, unless there were too many today. GitHub does the counting, so nothing has to be stored here.
 * Every issue and pull request counts, because GitHub leaves out the labels of a report if the token may not set them.
 */
async function hand(env: FeedbackEnv, issue: Issue): Promise<201 | 429 | 502> {
  const refused = (status: number): 502 => {
    console.error(`GitHub answered ${status}.`);
    return 502;
  };
  if (Date.now() < fullUntil) return 429;
  try {
    const earlier = await ask(env, `?state=all&sort=created&direction=desc&per_page=1&page=${MOST_A_DAY}`);
    if (!earlier.ok) return refused(earlier.status);
    const found: unknown = await earlier.json();
    const { created_at: at }: Record<string, unknown> = Object(Array.isArray(found) ? found[0] : null);
    if (typeof at === 'string' && Date.now() - Date.parse(at) < DAY) {
      fullUntil = Math.min(Date.now() + REMEMBERS, Date.parse(at) + DAY);
      return 429;
    }
    const { status } = await ask(env, '', issue);
    return status === 201 ? 201 : refused(status);
  } catch {
    // The error can have the token in it.
    console.error('GitHub did not answer.');
    return 502;
  }
}

async function take(request: Request, env: FeedbackEnv, home: string): Promise<number> {
  const played = request.headers.get('Origin');
  if (played === null || !isOurs(played, new URL(request.url))) return 403;
  if (!env.FEEDBACK_TOKEN) return 503;
  const isLong = Number(request.headers.get('Content-Length')) > MOST_CHARACTERS;
  const text = isLong ? null : await readText(request.body, MOST_CHARACTERS);
  if (text === null) return 413;
  const sealed = await unseal(text, MOST_CHARACTERS);
  const report = sealed.kind === 'open' ? parseReport(sealed.content) : null;
  return report ? hand(env, issueOf(report, played, home)) : 400;
}

/** GET says whether the game can send reports, and POST takes one. The answer is only a number, and never what GitHub said. */
export async function feedback(request: Request, env: FeedbackEnv): Promise<Response> {
  const url = new URL(request.url);
  const status = request.method === 'POST' ? await take(request, env, url.origin)
    : request.method !== 'GET' ? 405
      : env.FEEDBACK_TOKEN ? 204 : 503;
  const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
  const origin = request.headers.get('Origin');
  if (origin !== null && isOurs(origin, url)) headers.set('Access-Control-Allow-Origin', origin);
  return new Response(null, { status, headers });
}
