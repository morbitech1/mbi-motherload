import type { AchievementId } from '../data/achievements';
import { ORES } from '../data/ores';
import { h } from './dom';

/**
 * A locked badge is one dark shape. Two classes keep it readable then: a line with `cut` turns into a gap,
 * and so does an area with `hole`. A line with `gap` is one in color as well. See `.badge` in style.css.
 */

/** An arrow that goes down along a scale, further for a deeper goal. */
const depth = (tip: number, color: string): string =>
  `<path d="M1.5 3h21" fill="none" stroke-width="1.8"/><path d="M8 3v${tip - 8}H4.5l6.5 5 6.5-5H14V3z" fill="${color}"/>`
  + '<path d="M22 8v13.5M19.5 11H22M19.5 13.6H22M19.5 16.2H22M19.5 18.8H22M19.5 21.5H22" fill="none"/>';

/** The Keeper, with crystals on its back. */
const KEEPER = '<path d="M1.5 21.5 2.5 12l3.7 3L7.5 6l3 5L12.5 1.5 15 11l3-5 .5 9 3.5-3 .5 9.5z" fill="#d93a72"/>';

/** One bell of the Choir. */
const bell = (x: number, y: number, size: number, color: string): string =>
  `<path d="M${x - 0.25 * size} ${y - size}h${0.5 * size}l${0.18 * size} ${0.62 * size} ${0.24 * size} ${0.38 * size}h${-1.34 * size}l${0.24 * size} ${-0.38 * size}z" fill="${color}"/>`;

/** A shield that is only filled to a third, over the lower part of a boss. */
const thinShield = (x: number, y: number): string => {
  const outline = `M${x - 5.2} ${y}h10.4v5.2c0 3.4-2.2 5.2-5.2 6.8-3-1.6-5.2-3.4-5.2-6.8z`;
  return `<path class="gap" d="${outline}" fill="none" stroke-width="4.2"/><path d="${outline}" fill="#7fd6e6"/>`
    + `<path class="hole" d="M${x - 3.9} ${y + 1.3}h7.8v5.2h-7.8z" fill="#1b1424" stroke="none"/>`;
};

const gem = (row: number, column: number, color: string): string =>
  `<path d="M${12 + (column - row / 2) * 5.8} ${1 + row * 5.6}l2.4 2.5-2.4 2.5-2.4-2.5z" fill="${color}" stroke-width="0.8"/>`;

const note = (x: number, y: number, width: number, height: number): string =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="1" fill="#f2e6cf"/>`
  + `<circle cx="${x + width / 2}" cy="${y}" r="1.7" fill="#ef6a5b" stroke="none"/>`;

/** Five strokes, the last one across the others. */
const tally = (x: number, y: number): string =>
  `<path class="cut" d="M${x + 0.6} ${y}v5M${x + 2.4} ${y}v5M${x + 4.2} ${y}v5M${x + 6} ${y}v5M${x - 0.4} ${y + 4}l7.4-3" fill="none" stroke="#1f8a74" stroke-width="0.9"/>`;

/** The posts and beam of an outpost, standing at x, y. */
const gate = (x: number, y: number, size: number): string =>
  `<path d="M${x + size * 0.15} ${y}v${-size * 0.75}M${x + size * 0.85} ${y}v${-size * 0.75}" fill="none" stroke="#a8784a" stroke-width="${size * 0.15}"/>`
  + `<path d="M${x} ${y - size * 0.86}h${size}" fill="none" stroke="#4fd1b5" stroke-width="${size * 0.18}"/>`
  + `<rect x="${x + size * 0.36}" y="${y - size * 0.55}" width="${size * 0.28}" height="${size * 0.6}" fill="#4fd1b5" stroke="none"/>`;

const crystal = (x: number, top: number, bottom: number, half: number): string =>
  `<path d="M${x} ${top}l${half} ${half * 1.1}V${bottom - half * 1.1}L${x} ${bottom}l${-half}${-half * 1.1}V${top + half * 1.1}z" fill="#9a6bf0"/>`
  + `<path class="cut" d="M${x} ${top + 2}V${bottom - 2}" fill="none"/>`;

/** The rig from the side, without its wheels. */
const RIG = '<path d="M17 7.5 22.5 10.5 17 13.5z" fill="#c4c9d4"/><path d="M2 14C1.5 6.5 5 3 10 3s8.5 3.5 8 11z" fill="#3fae9f"/><circle class="hole" cx="12.5" cy="8.3" r="2.3" fill="#ffe3a1"/>';
/** The same rig in stone, with nobody in it. */
const STONE_BODY = '<path d="M17 7.5 22.5 10.5 17 13.5z" fill="#6b6c74"/><path d="M2 14C1.5 6.5 5 3 10 3s8.5 3.5 8 11z" fill="#a3a4ab"/>';
const STONE_RIG = `${STONE_BODY}<circle class="hole" cx="12.5" cy="8.3" r="2.3" fill="#26272e"/>`;
const wheel = (x: number, y: number): string => `<circle cx="${x}" cy="${y}" r="2" fill="#4a4356"/>`;
const star = (x: number, y: number): string => `<path d="M${x} ${y - 2.8}l.9 1.8 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3z" fill="#f2b14a" stroke="#f2b14a" stroke-width="0.5"/>`;

const BADGE_PATHS: Readonly<Record<AchievementId, string>> = {
  depth100: depth(11, '#a595ab'),
  depth500: depth(13.6, '#628996'),
  depth1000: depth(16.2, '#f0a020'),
  depth1600: depth(18.8, '#8a94b0'),
  depth2000: depth(21.5, '#ef6a5b'),
  wake: `${KEEPER}<path class="hole" d="M5.5 15.3l5 2.5a2.7 2.7 0 0 1-5-2.5zM18.5 15.3l-5 2.5a2.7 2.7 0 0 0 5-2.5z" fill="#ffe08a" stroke="none"/>`,
  beat: `${KEEPER}<path class="cut" d="M6 15l3.5 3.5M9.5 15 6 18.5M14.5 15l3.5 3.5M18 15l-3.5 3.5" fill="none" stroke-width="1.6"/>`,
  quiet: '<rect x="8.8" y="9" width="6.4" height="10.5" rx="1" fill="#ef6a5b"/><path d="M12 9c0-3 4-1.5 4-4.5" fill="none" stroke-width="1.6"/>'
    + '<path class="gap" d="M5 19 19 5" fill="none" stroke-width="4.4"/><circle cx="12" cy="12" r="10" fill="none" stroke="#f2b14a" stroke-width="2.2"/><path d="M5 19 19 5" fill="none" stroke="#f2b14a" stroke-width="2.2"/>',
  thinKeeper: `${KEEPER}${thinShield(12, 10.6)}`,
  hum: '<path d="M1.5 2.5h21" fill="none" stroke-width="2"/><path d="M5 2.5v5M12 2.5V10M19 2.5v5" fill="none"/>'
    + `${bell(5, 15, 7.5, '#d93a72')}${bell(19, 15, 7.5, '#d93a72')}${bell(12, 19, 9.5, '#ff9dbb')}<circle cx="12" cy="20.8" r="1.6" fill="#ffd98a"/>`,
  choir: `${bell(12, 21.5, 19, '#d93a72')}<path class="cut" d="M12.5 2.5 9.5 8l4.5 4-4 4 2.5 5.5" fill="none" stroke-width="1.8"/>`,
  offbeat: `<path d="M1.5 21.5 3 17l2 3 2-4.5 2.5 4 2.5-4 2.5 4L17 15.5 19 20l2-3 1.5 4.5z" fill="#ff9a4a"/>`
    + `<path class="gap" d="M4 12.5h16" fill="none" stroke-width="1.4" stroke-dasharray="2 2"/>${bell(12, 10.5, 9, '#ff9dbb')}`,
  thinChoir: `${bell(11.7, 19.5, 16, '#ff9dbb')}${thinShield(17.3, 10.6)}`,
  rumble: '<path d="M1.5 21.5V15l4 1.5 3-2.5 3.5 3 3.5-3 3 2.5 4-1.5v6.5z" fill="#8a5a90"/>'
    + '<path d="M4 10c1.5-2 3-2 4 0s2.5 2 4 0 2.5-2 4 0 2.5 2 4 0M6.5 5c1.2-1.6 2.4-1.6 3.5 0s2.8 1.6 4 0 2.4-1.6 3.5 0" fill="none" stroke="#c9bfae" stroke-width="2"/>',
  listener: '<path d="M2 21.5V9C2 4 5 2 7.5 1.5L8.5 6v15.5zM22 21.5V9c0-5-3-7-5.5-7.5L15.5 6v15.5z" fill="#c9bfae"/>'
    + '<path d="M8.5 6.5l3 1.5-3 1.5zM15.5 6.5l-3 1.5 3 1.5zM8.5 11l2.5 1.3-2.5 1.3zM15.5 11 13 12.3l2.5 1.3z" fill="#fffaf0" stroke-width="0.8"/><path class="hole" d="M8.5 21.5c0-6 7-6 7 0z" fill="#ff7a4a"/>',
  untouched: '<path d="M1.5 21.5V17h5l1.5-4.5h8l1.5 4.5h5v4.5z" fill="#8a5a90"/><path class="cut" d="M9 21.5l1-5.5M15 21.5l-1-5.5" fill="none"/>'
    + '<path d="M16 2.5c2.8.2 4.3 2 4 5.5H8.5C8.3 4.2 10.2 2.2 13 2.2c1 0 2 .1 3 .3z" fill="#3fae9f"/><path d="M1.5 4h4M3 7h3" fill="none" stroke="#f2b14a" stroke-width="1.8"/>',
  thinListener: '<path d="M1.5 21.5V9C1.5 4 4 2 6.5 1.5L7.5 6v15.5zM22.5 21.5V9c0-5-2.5-7-5-7.5L16.5 6v15.5z" fill="#c9bfae"/>'
    + `<path d="M7.5 4.5l3.5 1.7-3.5 1.7zM16.5 4.5 13 6.2l3.5 1.7z" fill="#fffaf0" stroke-width="0.8"/>${thinShield(12, 10.6)}`,
  jaws: '<path d="M1.5 2h5v20h-5zM17.5 2h5v20h-5z" fill="#5c6672"/>'
    + '<path d="M6.5 3l4 2.3-4 2.3zM6.5 9l4 2.3-4 2.3zM6.5 16.4l4 2.3-4 2.3zM17.5 3l-4 2.3 4 2.3zM17.5 9l-4 2.3 4 2.3zM17.5 16.4l-4 2.3 4 2.3z" fill="#fffaf0" stroke-width="0.8"/>',
  vise: '<path d="M1.5 2h5v20h-5zM17.5 2h5v20h-5z" fill="#5c6672"/><path d="M6.5 3l4 2.3-4 2.3zM17.5 16.4l-4 2.3 4 2.3z" fill="#fffaf0" stroke-width="0.8"/>'
    + '<circle cx="6.5" cy="14.5" r="3" fill="#f2b14a"/><circle cx="17.5" cy="8.5" r="3" fill="#f2b14a"/><path class="cut" d="M4.6 12.6l3.8 3.8M15.6 6.6l3.8 3.8" fill="none" stroke-width="1.5"/>',
  unbitten: '<path d="M1.5 1.5h21V5l-3 3.5L16.5 5l-3 3.5h-3L7.5 5l-3 3.5L1.5 5zM1.5 22.5h21V20l-3-3-3 3-3-3h-3l-3 3-3-3-3 3z" fill="#fffaf0"/>'
    + '<path d="M6 15.5c-.3-4 1.8-5.5 5-5.5s5.2 1.5 5 5.5z" fill="#3fae9f"/><circle class="hole" cx="12.8" cy="12.6" r="1.3" fill="#ffe3a1"/>',
  thinVise: '<path d="M1.5 2h4v20h-4zM18.5 2h4v20h-4z" fill="#5c6672"/>'
    + `<path d="M5.5 2.8l4.5 2.4-4.5 2.4zM18.5 2.8 14 5.2l4.5 2.4z" fill="#fffaf0" stroke-width="0.8"/>${thinShield(12, 10.6)}`,
  double: '<path d="M1.5 12h21" fill="none" stroke-width="1.4" stroke-dasharray="2 1.6"/>'
    + `<g transform="translate(3.2 1.6) scale(0.62)">${RIG}</g><g transform="translate(3.2 22.4) scale(0.62 -0.62)">${STONE_RIG}</g>`,
  understudy: '<g transform="rotate(14 12 12)"><rect x="4.4" y="3.2" width="17" height="4.6" rx="2.3" fill="#4a4356"/>'
    + '<path class="hole" d="M7.5 4.7h1.6v1.6H7.5zM12.1 4.7h1.6v1.6h-1.6zM16.7 4.7h1.6v1.6h-1.6z" fill="#f2b14a" stroke="none"/>'
    + `<g transform="translate(23 21.8) rotate(180)">${STONE_BODY}</g><path class="cut" d="M8.5 11.2l4 4M12.5 11.2l-4 4" fill="none" stroke-width="1.6"/></g><path d="M1.5 22.3h21" fill="none" stroke-width="1.8"/>`,
  unstruck: `<g transform="translate(2 8)">${RIG}</g>`
    + '<path d="M3 2.5h18" fill="none" stroke="#ef6a5b" stroke-width="2.6"/><path d="M6 6.5h12" fill="none" stroke="#f2b14a" stroke-width="1.6" stroke-dasharray="2.4 2"/>',
  tricked: `<g transform="translate(1.6 14.4) scale(0.86 -0.86)">${STONE_RIG}</g>`
    + '<rect x="7" y="16.5" width="10" height="5.5" rx="1" fill="#ef6a5b"/><path class="cut" d="M10 17.7l4 3M14 17.7l-4 3" fill="none" stroke-width="1.4"/>',
  thinUnderstudy: `<path d="M1.5 1.8h21" fill="none" stroke-width="1.8"/><g transform="translate(1 15.8) scale(0.95 -0.95)">${STONE_RIG}</g>${thinShield(8.6, 10.8)}`,
  curtain: '<path d="M1.5 3h21" fill="none" stroke-width="2"/><path d="M3 4.5h18v14.8l-2.25 2.2-2.25-2.2-2.25 2.2-2.25-2.2-2.25 2.2-2.25-2.2-2.25 2.2L3 19.3z" fill="#cfe9ec"/>'
    + '<path class="cut" d="M6.2 6.5v11M17.8 6.5v11" fill="none"/><path class="hole" d="M12 6.5l3.2 4.8L12 17.5l-3.2-6.2z" fill="#d93a72"/>',
  edges: '<path d="M1.5 3H5v18.5H1.5zM19 3h3.5v18.5H19z" fill="#8a94b0"/>'
    + '<path d="M7.5 12.5h9M10.5 9 7 12.5l3.5 3.5M13.5 9 17 12.5 13.5 16" fill="none" stroke="#f2b14a" stroke-width="2"/>',
  sale: '<path d="M12 2.5v18.5M7.5 21.5h9" fill="none" stroke-width="2"/><path d="M4.5 6.5 19.5 4.5" fill="none" stroke-width="1.6"/>'
    + '<path d="M5 6.5 1.5 14M5 6.5 8.5 14M19 4.5 15.5 12M19 4.5l3.5 7.5" fill="none" stroke-width="0.8"/>'
    + '<path d="M1 14.5h8c0 4-8 4-8 0zM15 12.5h8c0 4-8 4-8 0z" fill="#a8784a"/><path d="M3 14.3 3.3 11.5 5.5 10l1.5 2v2.3z" fill="#d9743f"/><circle cx="19" cy="10.3" r="1.9" fill="#f2b14a"/>',
  tiles: '<path d="M1.5 17h4.5v4.5H1.5zM7 17h4.5v4.5H7zM12.5 17H17v4.5h-4.5zM18 17h4.5v4.5H18zM1.5 11.5h4.5V16H1.5z" fill="#87513a" stroke-width="0.8"/>'
    + '<path d="M18 5.5 9.5 14" fill="none" stroke="#a8784a" stroke-width="2.4"/><path d="M10.5 3c5-1.5 11.5 5 10 10" fill="none" stroke="#c4c9d4" stroke-width="2.8"/>',
  ores: ORES.map((ore, i) => {
    const row = Math.floor((Math.sqrt(8 * i + 1) - 1) / 2);
    return gem(row, i - row * (row + 1) / 2, ore.color);
  }).join(''),
  relics: '<path d="M4 4.5c0-3 4-3 4 0" fill="none"/><rect x="1.5" y="4.5" width="9" height="6" rx="1" fill="#8a94b0"/><path class="cut" d="M1.5 7h9" fill="none"/>'
    + '<circle cx="18" cy="6" r="4.7" fill="#d19a6c"/><path class="cut" d="M18 6c.8-1 2.2 0 1.6 1.3-.8 1.6-3.7 1.2-3.7-1.4 0-2.5 3.2-3.3 4.8-1.7" fill="none"/>'
    + '<rect x="1.5" y="13.5" width="9" height="8.5" rx="1" fill="#628996"/><path class="cut" d="M4 16v3.5M6 16v2M8 16v3.5" fill="none"/>'
    + '<path d="M18 14c-3.8 0-2.6 3.5-3.7 5.2h7.4c-1.1-1.7.1-5.2-3.7-5.2zM18 14v-.8" fill="#f2b14a"/><path d="M13.3 21.9h9.4" fill="none" stroke-width="1.6"/>',
  job: `${note(4.5, 3, 15, 18.5)}<path class="cut" d="M8 7.5h8M8 10.5h5" fill="none" stroke="#a08c63"/><path class="cut" d="M8 16l3 2.5 5-6" fill="none" stroke="#1f8a74" stroke-width="2"/>`,
  tenJobs: `${note(2.5, 3, 19, 19)}${[6, 14.2].map((y) => tally(4.3, y) + tally(13, y)).join('')}`,
  payday: [0.9, 9, 17.1].map((x) => `${note(x, 3.5, 6, 11)}<path class="cut" d="M${x + 1.3} 9.5l1.4 1.5 2.1-3.5" fill="none" stroke="#1f8a74" stroke-width="1.4"/>`
    + `<circle cx="${x + 3}" cy="19.5" r="2.3" fill="#f2b14a"/>`).join(''),
  outpost: `${gate(4, 20.5, 16)}<path d="M1.5 21.5h21" fill="none" stroke-width="1.8"/>`,
  allOutposts: [gate(1.5, 10.5, 9), gate(13.5, 10.5, 9), gate(1.5, 22, 9), gate(13.5, 22, 9)].join(''),
  echo: `${crystal(12, 3, 21, 4)}<path d="M5.5 8c-2 2.5-2 5.5 0 8M18.5 8c2 2.5 2 5.5 0 8M2.7 5.5c-3 4-3 9 0 13M21.3 5.5c3 4 3 9 0 13" fill="none" stroke="#d8c4ff"/>`,
  bigEcho: `${crystal(5.5, 11, 22, 2.6)}${crystal(18.5, 11, 22, 2.6)}${crystal(12, 6, 22.5, 3.8)}<path d="M12 1v2.5M6 2.5l1.5 2.5M18 2.5 16.5 5M1.5 6.5 4 8M22.5 6.5 20 8" fill="none" stroke="#f2b14a" stroke-width="1.7"/>`,
  runEnded: `${crystal(12, 6.5, 17.5, 3)}<path d="M18.3 4.8A9.6 9.6 0 1 0 21.5 11" fill="none" stroke="#4fd1b5" stroke-width="2.2"/><path d="M19.5 1v5h-5" fill="none" stroke="#4fd1b5" stroke-width="2.2"/>`,
  topPart: '<circle cx="12" cy="15.5" r="6" fill="none" stroke="#8a94b0" stroke-width="3" stroke-dasharray="2.356" stroke-linecap="butt"/><circle cx="12" cy="15.5" r="5" fill="#8a94b0" stroke="none"/><circle class="hole" cx="12" cy="15.5" r="2.2" fill="#1b1424" stroke="none"/>'
    + '<path d="M7 6.5 6 1.5l3.3 2.3L12 1l2.7 2.8L18 1.5l-1 5z" fill="#f2b14a"/>',
  allParts: `<g transform="translate(0 -1.5)">${RIG}${wheel(5, 15)}${wheel(10, 15)}${wheel(15, 15)}</g>${star(5, 20.5)}${star(12, 20.5)}${star(19, 20.5)}`,
  fumes: '<path d="M2 13a10 10 0 0 1 20 0z" fill="#4a3d5c"/><path class="cut" d="M12 4.5v2M18.7 7.3l-1.3 1.3M5.3 7.3l1.3 1.3" fill="none"/><path class="cut" d="M12 11.5 4.5 10.5" fill="none" stroke="#ef6a5b" stroke-width="2"/>'
    + '<path d="M12 14.5c2.3 2.8 3 4 3 5.2a3 3 0 0 1-6 0c0-1.2.7-2.4 3-5.2z" fill="#f2b14a"/>',
  scraps: `<g transform="rotate(-9 5 20) translate(0 4.5)">${RIG}${wheel(5, 15)}<path class="cut" d="M6.5 3l1.5 3-2.5 2.5 2.5 2-1.5 4" fill="none" stroke="#1b1424" stroke-width="1.7"/></g>${wheel(20.5, 20)}<path d="M1 22.3h22M17 3.5l2-2M19.5 6h2.5" fill="none"/>`,
  landing: '<path d="M6 21.5V15M6 15 2.5 8.5M6 15l3.5-6.5" fill="none" stroke="#a8784a" stroke-width="2.6"/><path d="M2.5 8.5c1 4 6 4 7 0" fill="none"/>'
    + '<path d="M7.5 4.5C10-.5 18-.5 18.5 9.5M15.5 7.5l3 3 3-3" fill="none" stroke="#9cc4ff" stroke-width="1.7"/>'
    + '<path d="M14 18.5a4.5 5 0 0 1 9 0z" fill="#3fae9f"/><circle cx="16" cy="19.5" r="1.2" fill="#4a4356"/><circle cx="21" cy="19.5" r="1.2" fill="#4a4356"/><path d="M1.5 22h21.5" fill="none"/>',
  lost: '<path d="M4.5 21.5V9.5a7.5 7.5 0 0 1 15 0v12z" fill="#8a94b0"/><path d="M1.5 21.7h21" fill="none" stroke-width="1.8"/>'
    + '<path class="hole" d="M7.5 13.5a3.8 4.5 0 0 1 7.6 0zM15.6 10.5l2.7 1.5-2.7 1.5zM8 15.8a1.3 1.3 0 1 0 2.6 0 1.3 1.3 0 0 0-2.6 0zM12 15.8a1.3 1.3 0 1 0 2.6 0 1.3 1.3 0 0 0-2.6 0z" fill="#1b1424" stroke="none"/>',
};

/** The icon for a few achievements at once. */
const MEDAL = '<path d="M8 1.5 5 12M16 1.5 19 12M8 1.5h8" fill="none" stroke="#ef6a5b" stroke-width="2.6"/><circle cx="12" cy="15" r="7" fill="#f2b14a"/><path d="M8.5 15l2.5 2.5 4.5-5" fill="none" stroke="#1b1424" stroke-width="2"/>';

export function badgeIcon(id: AchievementId | null): HTMLElement {
  const span = h('span', { class: 'badge-icon' });
  span.innerHTML = `<svg viewBox="0 0 24 24" stroke="#f2e6cf" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${id ? BADGE_PATHS[id] : MEDAL}</svg>`;
  return span;
}
