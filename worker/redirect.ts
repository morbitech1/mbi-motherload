/**
 * Cloudflare builds the address of a preview in two ways: https://pr-17-gravelheart.<subdomain>.workers.dev, and
 * https://pr-17.<domain> on a domain of your own.
 */
export const previewHost = (number: string, host: string): string => `pr-${number}${host.endsWith('.workers.dev') ? '-' : '.'}${host}`;

/** The preview of pull request 17 has an address of its own, and this makes /17 a short way to it. */
export default {
  fetch(request: Request): Response {
    const { pathname, hostname } = new URL(request.url);
    // Nine digits are plenty, and a much longer number would not fit into an address.
    const number = /^\/([1-9]\d{0,8})\/?$/.exec(pathname)?.[1];
    // Without this script, Cloudflare answers a path without a file in the same way.
    if (number === undefined) return new Response(null, { status: 404 });
    return Response.redirect(`https://${previewHost(number, hostname)}/`, 302);
  },
};
