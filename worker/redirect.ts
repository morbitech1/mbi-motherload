/**
 * Cloudflare serves the game itself, so only a path without a file gets here. The preview of pull request 17
 * has an address of its own, and this makes /17 a short way to it. Cloudflare builds that address in two ways:
 * https://pr-17-gravelheart.<subdomain>.workers.dev, and https://pr-17.<domain> on a domain of your own.
 */
export default {
  fetch(request: Request): Response {
    const { pathname, hostname } = new URL(request.url);
    // Nine digits are plenty, and a much longer number would not fit into an address.
    const number = /^\/([1-9]\d{0,8})\/?$/.exec(pathname)?.[1];
    // Without this script, Cloudflare answers a path without a file in the same way.
    if (number === undefined) return new Response(null, { status: 404 });
    return Response.redirect(`https://pr-${number}${hostname.endsWith('.workers.dev') ? '-' : '.'}${hostname}/`, 302);
  },
};
