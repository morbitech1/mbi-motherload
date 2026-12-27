import { isRecord, type SaveStore } from '../sim/save';

export const ZOOM_KEY = 'gravelheart.zoom';
/** What one press of a key or button does. */
export const ZOOM_STEP = 1.2;
/** Pixels in a line and in a page, for browsers that count the wheel in those. */
const WHEEL_UNITS = [1, 33, 800] as const;
/** Fingers closer than this many pixels count as this far apart, or a tiny move would zoom a lot. */
const MIN_SPREAD = 40;

/** Without a zoom, an upright screen shows far fewer columns than the same one held sideways, so each way has its own. */
export interface Zooms {
  upright: number;
  sideways: number;
}
export const screenWay = (): keyof Zooms => (window.innerHeight > window.innerWidth ? 'upright' : 'sideways');

const parseZoom = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 1);

/** The zoom belongs to the device and not to the run. Without storage it is the standard one. */
export function loadZooms(store: SaveStore): Zooms {
  try {
    const stored: unknown = JSON.parse(store.getItem(ZOOM_KEY) ?? '1');
    // At first there was one number for both ways.
    const { upright, sideways } = isRecord(stored) ? stored : { upright: stored, sideways: stored };
    return { upright: parseZoom(upright), sideways: parseZoom(sideways) };
  } catch {
    return { upright: 1, sideways: 1 };
  }
}

export function saveZooms(store: SaveStore, zooms: Zooms): void {
  try {
    store.setItem(ZOOM_KEY, JSON.stringify(zooms));
  } catch {
    // The zoom then lasts until the page closes.
  }
}

/** Calls back with a factor for the mouse wheel and for two fingers on the game. */
export function watchZoom(canvas: HTMLElement, onZoom: (factor: number) => void): void {
  canvas.addEventListener('wheel', (e) => {
    // With Ctrl, the browser zooms the page.
    if (!e.ctrlKey) onZoom(Math.exp(-e.deltaY * (WHEEL_UNITS[e.deltaMode] ?? 1) * 0.0015));
  }, { passive: true });

  // Fingers on the joypad and the buttons never get here, because those lie over the canvas.
  const fingers = new Map<number, { readonly x: number; readonly y: number }>();
  const spread = (): number => {
    const [a, b] = [...fingers.values()];
    return a && b ? Math.max(MIN_SPREAD, Math.hypot(a.x - b.x, a.y - b.y)) : MIN_SPREAD;
  };
  // A first finger is alone, wherever it lands. If others are left, the browser never said that they lifted.
  window.addEventListener('pointerdown', (e) => { if (e.isPrimary) fingers.clear(); }, { capture: true });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    const before = spread();
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 2) onZoom(spread() / before);
  });
  for (const kind of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(kind, (e) => fingers.delete(e.pointerId));
}
