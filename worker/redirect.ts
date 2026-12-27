/**
 * Cloudflare serves the game itself, so only a path without a file gets here. The preview of pull request 17
 * has an address of its own, https://pr-17-gravelheart.<subdomain>.workers.dev. This makes /17 a short way to it.
 */
export default {
  fetch(request: Request): Response {
    const { pathname, hostname } = new URL(request.url);
    // Nine digits are plenty, and a much longer number would not fit into an address.
    const number = /^\/([1-9]\d{0,8})\/?$/.exec(pathname)?.[1];
    // Without this script, Cloudflare answers a path without a file in the same way.
    if (number === undefined) return new Response(null, { status: 404 });
    return Response.redirect(`https://pr-${number}-${hostname}/`, 302);
  },
};
