import { feedback, type FeedbackEnv } from './feedback';
import redirect from './redirect';

/** Cloudflare serves the game itself, so only a path without a file gets here. */
export default {
  fetch(request: Request, env: FeedbackEnv): Response | Promise<Response> {
    return new URL(request.url).pathname === '/feedback' ? feedback(request, env) : redirect.fetch(request);
  },
};
