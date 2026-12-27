/**
 * The game runs in a browser, so the type check must not know Node's names. If it ever does, the line
 * below has no error to expect, and the build fails. Nothing imports this file.
 */
// @ts-expect-error `process` exists only in Node.
export type NodeOnly = typeof process;
