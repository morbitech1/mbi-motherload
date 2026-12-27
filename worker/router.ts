/**
 * Cloudflare serves the built game itself, so only a path without a file gets here. The preview of pull
 * request 16 lies at /16/, in a Worker of its own named gravelheart-pr-16. This passes the request on to
 * it, so a pull request never changes the published game.
 */
export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // Nine digits are plenty, and a much longer number would not fit into the name of a Worker.
    const [, number, file] = /^\/([1-9]\d{0,8})(?:\/(.*))?$/.exec(url.pathname) ?? [];
    if (number === undefined) return new Response('Not found', { status: 404 });

    url.hostname = url.hostname.replace(/^[^.]+/, `gravelheart-pr-${number}`);
    // The browser has to follow redirects itself. Otherwise /16 would show the page, but not find its files.
    const answer = await fetch(new Request(url, request), { redirect: 'manual' });
    // Every preview has a start page, so only a missing start page means that there is no preview.
    if (answer.status !== 404 || file) return answer;
    return new Response(
      `There is no preview here. Pull request ${number} may be closed, or its checks have not passed yet. A new preview can take two minutes to appear.`,
      { status: 404 },
    );
  },
};
