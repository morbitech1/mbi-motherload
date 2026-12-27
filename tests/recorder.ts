import { afterEach, beforeEach, vi } from 'vitest';

export interface Call { readonly name: string; readonly args: readonly unknown[] }
export type Recorded = CanvasRenderingContext2D & { readonly calls: Call[] };

/** A 2D context that writes down what is drawn, because jsdom has none. */
function recorder(canvas: HTMLCanvasElement): Recorded {
  const calls: Call[] = [];
  const known: Record<string | symbol, unknown> = {
    canvas, calls,
    measureText: () => ({ width: 0 }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
  };
  return new Proxy(Object.create(null), {
    get: (_, key) => known[key] ?? ((...args: unknown[]) => { calls.push({ name: String(key), args }); }),
    set: (_, key, value) => { known[key] = value; return true; },
  });
}

const contexts = new WeakMap<HTMLCanvasElement, Recorded>();
export function contextOf(canvas: HTMLCanvasElement): Recorded {
  const ctx = contexts.get(canvas) ?? recorder(canvas);
  contexts.set(canvas, ctx);
  return ctx;
}

export function makeContext(width: number, height: number): Recorded {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  return contextOf(canvas);
}

/** Gives every canvas in a test file a context that writes down what is drawn. */
export function recordDrawing(): void {
  beforeEach(() => {
    const getContext: unknown = function (this: HTMLCanvasElement) { return contextOf(this); };
    Object.assign(HTMLCanvasElement.prototype, { getContext });
  });
  afterEach(() => { vi.restoreAllMocks(); });
}
