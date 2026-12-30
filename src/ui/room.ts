import type { Edges } from '../render/view';
import { coveredByControls, usesTouch } from './touch';

/** CSS pixels. The items below the floor take this much. */
const ITEMS = 76;
const GAP = 5;

/** How far down something reaches from the top of the window, and 0 if it does not show. */
const bottomOf = (selector: string): number => document.querySelector(selector)?.getBoundingClientRect().bottom ?? 0;

/**
 * What the panels take from each edge of the window while a room has to show from its floor to its ceiling. Nothing
 * may lie over the floor or the ceiling then, so in a wide window messages go below the gauges at the side. In a narrow
 * one, the room gets smaller while there is a message above it.
 */
export function roomEdges(): Edges {
  const { sides, bottom } = coveredByControls();
  const bar = bottomOf('.boss');
  if (window.innerHeight > window.innerWidth) return { top: Math.max(bar, bottomOf('#radio'), bottomOf('#banner')) + GAP, bottom: usesTouch() ? bottom : ITEMS, sides };
  const column = document.querySelector('.gauges')?.getBoundingClientRect().right ?? 0;
  const items = document.querySelector('.hotbar')?.getBoundingClientRect();
  const isBeside = usesTouch() || (items !== undefined && items.left < column);
  return { top: bar + GAP, bottom: isBeside ? GAP : ITEMS, sides: usesTouch() ? sides : column + GAP };
}
