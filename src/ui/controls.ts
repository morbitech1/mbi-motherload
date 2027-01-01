import { CUT } from '../config';
import { AUGMENT_IDS } from '../data/augments';
import { MOVE_IDS, type MoveId } from '../data/moves';
import { rulesOf } from '../sim/augments';
import { FAR } from '../sim/augments/cut';
import { flipSeconds } from '../sim/augments/flip';
import { canMove, levelOf } from '../sim/augments/level';
import { flipWait } from '../sim/flip';
import type { Game } from '../sim/state';
import { h } from './dom';
import type { MenuView } from './menu';
import { joypadIsAway, usesTouch } from './touch';

/** How often a thumb has to push for a slam toward the ceiling. */
const TWICE = 'twice while you fall up, and let go in between. In the chamber of a boss, once is enough';

const row = (key: string, text: string): readonly HTMLElement[] => [h('dt', {}, key), h('dd', {}, text)];

/** What Dead weight does. A run from before the augments has level 0 and what level 1 does, here and below. */
function slamText(g: Game): string {
  const smash = 'After 12, you smash rock one kind too hard for your drill, but that costs about 8 hull';
  switch (levelOf(g, 'slam')) {
    case 0:
    case 1: return `After a fall of 3 tiles, you break the ground. ${smash}. Anything inside is lost`;
    case 2: return `After a fall of 3 tiles, you break the ground, one row for every 2 tiles and at most 8, and you keep the ore. ${smash}. Fly up to stop`;
    case 3: return 'After a fall of 3 tiles, you break one row for each tile, through any rock, and you keep the ore. Fly up to stop';
  }
}

function cutText(g: Game): string {
  const wait = `After that, it needs ${CUT.wait} seconds`;
  switch (levelOf(g, 'cut')) {
    case 0:
    case 1: return `Below ground, you shoot ${CUT.tiles} tiles in the direction you hold or face, through ground or air. ${wait}`;
    case 2: return `Below ground, you shoot ${FAR} tiles in the direction you hold or face, or straight down while you hold Down, through ground or air. ${wait}`;
    case 3: return `Below ground, you shoot in the direction you hold or face, or straight down while you hold Down, until you come into a cave. Press again to stop early. ${wait}, or none if you went through ore`;
  }
}

function flipText(g: Game, how: string): string {
  const seconds = flipSeconds(g);
  const [time, stop] = seconds === null ? ['for as long as you have fuel', 'turn back'] : [`for ${seconds} seconds`, 'stop early'];
  return `Below ground, you fall up ${time}, and so does everything loose. ${how}. It burns twice the fuel of flying. Press again to ${stop}. After that, it needs ${flipWait(g)} seconds`;
}

function pitchText(g: Game): string {
  const finds = 'It turns to a relic within 15 tiles, or to an echo or a lot of ore while you see nothing good nearby.';
  const fight = 'In a fight, it turns red and points to where the next hit comes from';
  switch (levelOf(g, 'pitch')) {
    case 0:
    case 1: return `Below ground, a pointer shows for 3 seconds, at most every 20. ${finds} ${fight}`;
    case 2: return `Below ground, a pointer always shows. ${finds} It marks gas within 5 tiles. ${fight}`;
    case 3: return `Below ground, a pointer always shows. ${finds} It marks gas within 5 tiles, and what is hidden glows through the ground. ${fight}`;
  }
}

/** The other augments that the rig has now. What they say about themselves names their keys, if they have any. */
const others = (g: Game): readonly HTMLElement[] => AUGMENT_IDS.filter((id) => !MOVE_IDS.some((move) => move === id)).flatMap((id) => {
  const level = levelOf(g, id);
  if (level === 0) return [];
  const { name, blurb, levels } = rulesOf(id);
  const stop = id === 'rocket' && usesTouch() ? ' You can also hold below the rig to stop it.' : '';
  return row(name, `${blurb}${stop} Now: ${levels[level - 1]}`);
});

/** With what the rig of this game can do now. Without a game, only what every rig can do. */
export function controlsView(g: Game | null, onClose: () => void): MenuView {
  const can = (move: MoveId): boolean => g !== null && canMove(g, move);
  const canFlip = can('flip');
  const slam = (how: string, up: string): readonly HTMLElement[] => (g && can('slam') ? row('In the air', `${how} for Dead weight${canFlip ? `, ${up}` : ''}. ${slamText(g)}`) : []);
  const pitch = g && can('pitch') ? row('No key', `Perfect pitch works by itself. ${pitchText(g)}`) : [];
  const flip = (key: string, how: string): readonly HTMLElement[] => (g && canFlip ? row(key, `Wrong way up. ${flipText(g, how)}`) : []);
  const fly = canFlip ? 'Fly. You only dig upward with Wrong way up' : 'Fly. You cannot dig upward';
  const cut = (key: string, more: string): readonly HTMLElement[] => (g && can('cut') ? row(key, `Short cut. ${cutText(g)}. ${more}`) : []);
  return {
    title: 'Controls', onClose, startsAtTop: true,
    body: [
      h('dl', { class: 'keys' },
        ...(usesTouch() ? [
          ...(joypadIsAway() ? [
            ...row('Hold the game', 'The rig goes toward your finger. It drives, flies, or digs sideways'),
            ...row('Hold below it', 'Dig down. Press right below the rig while it stands, and hold until the ring is full. If the ring is dashed, lift and press again'),
            ...slam('Hold below the rig', `or above it ${TWICE}`),
            ...row('Tap the game', 'Move about one tile, or dig one'),
            ...row('Yellow name', 'Tap it, or tap the rig, to enter a building or travel to and from an outpost'),
            ...row('Small joypad', 'Tap it to get the joypad back'),
          ] : [
            ...row('Joypad left, right', 'Drive, and dig sideways when you push against a wall'),
            ...row('Joypad up', fly),
            ...row('Joypad down', 'Dig down'),
            ...slam('Push down', `or up ${TWICE}`),
            ...row('Joypad middle', 'Tap it while it is yellow, to enter a building or travel to and from an outpost'),
            ...row('Or hold the game', 'The rig goes toward your finger. To dig down, press right below it and hold'),
          ]),
          ...cut('Round button', 'It is above the place of the joypad'),
          ...flip(can('cut') ? 'Second round button' : 'Round button', joypadIsAway() ? 'To drill into the ceiling, press right above the rig and hold' : 'Push the joypad up to drill into the ceiling'),
          ...row('Icons', 'Open the cargo bay, pause, or use an item'),
          ...row('Pause menu', 'Choose how you steer and on which side, zoom, or turn the sound on or off'),
          ...row('Two fingers', 'Pinch or spread them on the game to zoom'),
        ] : [
          ...row('Left, right', 'Drive, and dig sideways when you push against a wall'),
          ...row('Up or Space', fly),
          ...row('Down', 'Dig down'),
          ...slam('Press down', 'also while you fall up'),
          ...row('Mouse', 'Hold the left button where the rig should go. To dig down, press right below the rig and hold'),
          ...row('E or Enter', 'Enter a building, or travel to and from an outpost'),
          ...cut('E elsewhere', 'At an outpost, E travels'),
          ...flip('Q', 'Down drills into the ceiling then, and Up flies away from it'),
          ...row('1 to 8', 'Use an item'),
          ...row('C', 'Open the cargo bay'),
          ...row('Esc', 'Pause'),
          ...row('M', 'Sound on or off'),
          ...row('+ and -', 'Zoom in and out. The mouse wheel does too'),
        ]),
        ...pitch, ...(g?.augments ? others(g) : [])),
      g ? null : h('p', { class: 'dim' }, 'Some augments add controls. Once one of them is on your rig, it stands here too.'),
      h('p', { class: 'dim' }, `${usesTouch() ? '' : 'W, A, S and D also work. '}You can only dig while standing on the ground${canFlip ? ', or on the ceiling while you are upside down' : ''}.`),
      h('button', { class: 'wide primary', key: 'ok', onClick: onClose }, 'Back'),
    ],
  };
}
