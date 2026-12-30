import type { ItemId } from '../data/items';
import { ORES, RELICS } from '../data/ores';
import { paintOreIcon, paintRelic } from '../render/ores';
import { pick } from '../util';
import { h } from './dom';

const cache = new Map<string, string>();

function image(key: string, paint: () => HTMLCanvasElement): HTMLImageElement {
  let url = cache.get(key);
  if (!url) {
    url = paint().toDataURL();
    cache.set(key, url);
  }
  const img = h('img', { class: 'icon' });
  img.src = url;
  img.alt = '';
  return img;
}

export const oreIcon = (index: number): HTMLImageElement => image(`ore${index}`, () => paintOreIcon(pick(ORES, index), 64));
export const relicIcon = (index: number): HTMLImageElement => image(`relic${index % RELICS.length}`, () => paintRelic(index, 64));

const ITEM_PATHS: Readonly<Record<ItemId, string>> = {
  jerrycan: '<path d="M5 7h10l4 4v11H5z" fill="#d9774a"/><path d="M8 7V4h5v3M8 12l8 7M16 12l-8 7" fill="none"/>',
  foam: '<rect x="8" y="9" width="8" height="13" rx="2" fill="#4fd1b5"/><path d="M10 9V6h4v3M10 6H6M4 4l1 1M3 7h1" fill="none"/><path d="M12 13v5M9.5 15.5h5" fill="none"/>',
  cap: '<rect x="9" y="9" width="6" height="13" rx="1" fill="#ef6a5b"/><path d="M12 9c0-4 5-2 5-6" fill="none"/><circle cx="17" cy="3" r="1.5" fill="#ffd98a"/>',
  breach: '<rect x="3" y="10" width="5" height="12" rx="1" fill="#ef6a5b"/><rect x="9.5" y="10" width="5" height="12" rx="1" fill="#ef6a5b"/><rect x="16" y="10" width="5" height="12" rx="1" fill="#ef6a5b"/><path d="M3 16h18M12 10c0-4 5-2 5-6" fill="none"/><circle cx="17" cy="3.5" r="1.5" fill="#ffd98a"/>',
  slingshot: '<path d="M12 22v-8M12 14 6 5M12 14l6-9" fill="none" stroke="#a8784a" stroke-width="3"/><path d="M6 5c2 6 10 6 12 0" fill="none"/><circle cx="12" cy="9.5" r="2" fill="#9cc4ff"/>',
  outpost: '<path d="M6 21V7M18 21V7" fill="none" stroke="#a8784a" stroke-width="3"/><path d="M4 6h16" fill="none" stroke="#4fd1b5" stroke-width="3"/><path d="M9 20v-9h6v9z" fill="#4fd1b5" stroke="none" opacity="0.55"/><path d="M3 22h18" fill="none"/>',
  fork: '<path d="M8 3v8a4 4 0 0 0 8 0V3M12 15v7" fill="none" stroke="#ff9dbb" stroke-width="3"/><path d="M4.5 5v5M19.5 5v5M2 6.5v2M22 6.5v2" fill="none"/>',
  recall: '<path d="M12 22V6M6 11l6-7 6 7" fill="none" stroke="#4fd1b5" stroke-width="3"/><path d="M4 22h16M4 2h16" fill="none"/>',
};

const CONTROL_PATHS = {
  cargo: '<path d="M12 2.5 21 7v10l-9 4.5L3 17V7z" fill="#9cc4ff" fill-opacity="0.35"/><path d="M3 7l9 4.5L21 7M12 11.5v10" fill="none"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="#f2e6cf"/><rect x="14" y="4" width="4" height="16" rx="1" fill="#f2e6cf"/>',
  joypad: '<circle cx="12" cy="12" r="9.5" fill="#f2e6cf" fill-opacity="0.12"/><circle cx="12" cy="12" r="3.4" fill="#f2e6cf"/><path d="M10.3 5.6 12 4l1.7 1.6M10.3 18.4 12 20l1.7-1.6M5.6 10.3 4 12l1.6 1.7M18.4 10.3 20 12l-1.6 1.7" fill="none"/>',
  cut: '<path d="M9 5c6 .5 10.5 3 12.5 7-2 4-6.5 6.5-12.5 7 2.5-4.5 2.5-9.5 0-14z" fill="#fff3d6"/><path d="M5.5 7.5H2M6.5 12H1.5M5.5 16.5H2" fill="none" stroke-width="2"/>',
  flip: '<path d="M2.5 2.5h19" fill="none" stroke-width="2"/><path d="M8.5 21V9H5l6-6 6 6h-3.5v12z" fill="#fff3d6" transform="translate(-2.5 1)"/><path d="M18.5 9v9.5M15.8 16l2.7 2.7 2.7-2.7" fill="none" stroke-width="2"/>',
  // These three stand on the yellow knob of the joypad, or on the yellow button in its corner.
  door: '<path d="M6 21V3h12v18M3 21h18M14.5 12v1.5" fill="none" stroke="#1b1424" stroke-width="2.4"/>',
  up: '<path d="M12 21V4M5 11l7-7 7 7" fill="none" stroke="#1b1424" stroke-width="3"/>',
  down: '<path d="M12 3v17M5 13l7 7 7-7" fill="none" stroke="#1b1424" stroke-width="3"/>',
} as const;
export type ControlIcon = keyof typeof CONTROL_PATHS;

function drawing(paths: string): HTMLElement {
  const span = h('span', { class: 'icon' });
  span.innerHTML = `<svg viewBox="0 0 24 24" stroke="#f2e6cf" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${paths}</svg>`;
  return span;
}

export const itemIcon = (id: ItemId): HTMLElement => drawing(ITEM_PATHS[id]);
export const controlIcon = (name: ControlIcon): HTMLElement => drawing(CONTROL_PATHS[name]);
