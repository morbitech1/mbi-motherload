import { LOW_FRACTION, RIG, WORLD } from './config';
import { BUILDINGS, type Building } from './data/buildings';
import { ENDING } from './data/radio';
import { STRATA, stratumIndexAt } from './data/strata';
import { Effects } from './render/fx';
import { Scene } from './render/scene';
import { Input, type Command } from './input';
import { Sound } from './audio/audio';
import { startRadio, step, useItem } from './sim/game';
import { gateAt, outpostMeters, outpostSide, travel, type Gate, type Outpost } from './sim/outposts';
import { placeRig } from './sim/rig';
import { cashIn, dropEndedSave, hasEnded, loadProfile } from './sim/profile';
import { hasSave, loadGame, saveGame } from './sim/save';
import { createGame, maxFuel, wreck, type Game, type WreckCause } from './sim/state';
import { byId, h } from './ui/dom';
import { Hud, RadioPanel, Toast } from './ui/hud';
import { MenuHost, type MenuView } from './ui/menu';
import { perksView } from './ui/perks';
import { cargoView, shopView } from './ui/shops';
import { Corner } from './ui/corner';
import { Steer } from './ui/steer';
import { Stick, type Entry } from './ui/stick';
import { joypadIsAway, joypadSide, loadJoypad, loadSide, setJoypadAway, switchSide, usesTouch, watchTouch } from './ui/touch';
import { loadZooms, saveZooms, screenWay, watchZoom, ZOOM_STEP } from './ui/zoom';
import { formatEchoes, formatInt, pick } from './util';

const STEP = 1 / 120;

const WRECK_TEXT: Readonly<Record<WreckCause, string>> = {
  fuel: 'The tank ran dry. The air pump stopped a minute later.',
  fall: 'You hit the ground too fast. Brake with the thrusters before you land.',
  magma: 'The magma ate through the hull. Cooling cuts the damage.',
  gas: 'A gas pocket went off against the hull. Watch for faint bubbles in the ground.',
  keeper: 'The Keeper broke the rig apart.',
  scuttle: 'You blew up the rig yourself. It was a clean job.',
};

type Phase = 'title' | 'playing' | 'wrecked';

const canvas = byId('game');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('#game must be a canvas');

const store = window.localStorage;
const zooms = loadZooms(store);
let way = screenWay();
const scene = new Scene(canvas, zooms[way]);
const fx = new Effects();
const sound = new Sound();
const menu = new MenuHost();
const radio = new RadioPanel();
const toast = new Toast();

let game: Game = createGame(20260);
let phase: Phase = 'title';
let wreckTimer = 0;
let endingTimer = 0;

const newSeed = (): number => Math.floor(Math.random() * 2 ** 31);

watchTouch();
loadSide(store);
loadJoypad(store);
watchZoom(canvas, zoomBy);
const isPlaying = (): boolean => phase === 'playing' && !menu.isOpen;
const input = new Input(isPlaying, onCommand);
const send = (command: Command) => (): void => { if (isPlaying()) onCommand(command); };
const stick = new Stick((controls) => { input.stick = controls; }, send({ kind: 'dock' }));
const hud = new Hud({
  onItem: (id) => send({ kind: 'item', id })(),
  onDock: send({ kind: 'dock' }),
  onCargo: send({ kind: 'cargo' }),
  onPause: send({ kind: 'pause' }),
}, stick);
const corner = new Corner(send({ kind: 'dock' }), () => useJoypad(true));
const steer = new Steer(canvas, {
  isPlaying,
  isJoypadHeld: () => stick.isHeld,
  isNearJoypad: (at) => !joypadIsAway() && stick.isNear(at),
  isSecondClick: () => menu.isSecondClick(),
  onTapRig: () => corner.press(),
  onHabit: () => { if (usesTouch() && !joypadIsAway()) useJoypad(false); },
});
byId('hud').prepend(...steer.marks);
byId('hud').append(corner.root);

function zoomBy(factor: number): void {
  scene.zoomBy(factor, game);
  keepZoom();
}

function keepZoom(): void {
  zooms[way] = scene.zoom;
  saveZooms(store, zooms);
}

function nearBuilding(g: Game): Building | null {
  if (!g.rig.grounded || g.rig.y > 0) return null;
  return BUILDINGS.find((b) => g.rig.x >= b.x - 0.2 && g.rig.x <= b.x + b.width + 0.2) ?? null;
}

function openMenu(render: () => MenuView): void {
  steer.release(); // A finger can still rest on the game.
  menu.open(render);
}

function closeMenu(): void {
  menu.close();
  sound.click();
}

function begin(next: Game): void {
  game = next;
  endingTimer = 0;
  phase = 'playing';
  fx.clear();
  radio.clear();
  hud.start(game);
  hud.show(true);
  menu.close();
  scene.snapTo(game);
}

/** Saves the game, but not after its run has ended in another tab. By then the save may hold a newer run. */
const save = (): boolean => !hasEnded(store, game) && saveGame(store, game);

function startNew(): void {
  sound.start();
  begin(createGame(newSeed(), loadProfile(store).perks));
  startRadio(game);
  save();
}

function continueSaved(): void {
  sound.start();
  dropEndedSave(store);
  const result = loadGame(store);
  switch (result.kind) {
    case 'loaded': begin(result.game); return;
    case 'none': startNew(); return;
    case 'broken':
      openMenu(() => ({
        title: 'Save not readable',
        body: [
          h('p', {}, `The saved game could not be opened (${result.reason}). Starting a new game will replace it.`),
          h('button', { class: 'wide', key: 'new', onClick: startNew }, 'Start a new game'),
          h('button', { class: 'wide primary', key: 'back', onClick: showTitle }, 'Back to the title'),
        ],
      }));
      return;
    default: {
      const _exhaustive: never = result;
      return _exhaustive;
    }
  }
}

function confirmNew(): void {
  if (!hasSave(store)) { startNew(); return; }
  const saved = loadGame(store);
  const echoes = saved.kind === 'loaded' ? saved.game.echoes : 0;
  openMenu(() => ({
    title: 'Replace your save?', onClose: showTitle,
    body: [
      h('p', {}, 'There is one save slot. A new game overwrites it.'),
      echoes > 0 ? h('p', { class: 'bad' }, `You also lose its ${formatEchoes(echoes)}. To keep ${echoes === 1 ? 'it' : 'them'}, continue that game, scuttle the rig from the pause menu, and end the run.`) : null,
      h('button', { class: 'wide primary', key: 'keep', onClick: showTitle }, 'Keep my save'),
      h('button', { class: 'wide', key: 'replace', onClick: startNew }, 'Start over'),
    ],
  }));
}

function controlsView(onClose: () => void): MenuView {
  const row = (key: string, text: string): HTMLElement[] => [h('dt', {}, key), h('dd', {}, text)];
  return {
    title: 'Controls', onClose,
    body: [
      h('dl', { class: 'keys' },
        ...(usesTouch() ? [
          ...(joypadIsAway() ? [
            ...row('Hold the game', 'The rig goes toward your finger. It drives, flies, or digs sideways'),
            ...row('Hold below it', 'Dig down. Press right below the rig while it stands, and hold until the ring is full'),
            ...row('Tap the game', 'Move about one tile, or dig one'),
            ...row('Yellow name', 'Tap it, or tap the rig, to enter a building or travel to and from an outpost'),
            ...row('Small joypad', 'Tap it to get the joypad back'),
          ] : [
            ...row('Joypad left, right', 'Drive, and dig sideways when you push against a wall'),
            ...row('Joypad up', 'Fly. You cannot dig upward'),
            ...row('Joypad down', 'Dig down'),
            ...row('Joypad middle', 'Tap it while it is yellow, to enter a building or travel to and from an outpost'),
            ...row('Or hold the game', 'The rig goes toward your finger. To dig down, press right below it and hold'),
          ]),
          ...row('Icons', 'Open the cargo bay, pause, or use an item'),
          ...row('Pause menu', 'Choose how you steer and on which side, zoom, or turn the sound on or off'),
          ...row('Two fingers', 'Pinch or spread them on the game to zoom'),
        ] : [
          ...row('Left, right', 'Drive, and dig sideways when you push against a wall'),
          ...row('Up or Space', 'Fly. You cannot dig upward'),
          ...row('Down', 'Dig down'),
          ...row('Mouse', 'Hold the left button where the rig should go. To dig down, press right below the rig and hold'),
          ...row('E or Enter', 'Enter a building, or travel to and from an outpost'),
          ...row('1 to 7', 'Use an item'),
          ...row('C', 'Open the cargo bay'),
          ...row('Esc', 'Pause'),
          ...row('M', 'Sound on or off'),
          ...row('+ and -', 'Zoom in and out. The mouse wheel does too'),
        ])),
      h('p', { class: 'dim' }, usesTouch() ? 'You can only dig while standing on the ground.' : 'W, A, S and D also work. You can only dig while standing on the ground.'),
      h('button', { class: 'wide primary', key: 'ok', onClick: onClose }, 'Back'),
    ],
  };
}

function showTitle(): void {
  phase = 'title';
  hud.show(false);
  radio.clear();
  dropEndedSave(store);
  const saved = hasSave(store);
  const profile = loadProfile(store);
  openMenu(() => ({
    title: 'Gravelheart', className: 'title',
    body: [
      h('p', {}, 'The moon hums at night. Your job is to dig.'),
      saved ? h('button', { class: 'wide primary', key: 'continue', onClick: continueSaved }, 'Continue') : null,
      h('button', { class: saved ? 'wide' : 'wide primary', key: 'new', onClick: confirmNew }, 'New game'),
      profile.echoes > 0 || profile.runsEnded > 0
        ? h('button', { class: 'wide', key: 'perks', onClick: showPerks }, 'Permanent upgrades')
        : null,
      h('button', { class: 'wide', key: 'controls', onClick: () => openMenu(() => controlsView(showTitle)) }, 'Controls'),
    ],
  }));
}

/** Echoes that no save has yet. Going back to the last save loses them. */
function unsavedEchoes(): number {
  const saved = loadGame(store);
  return game.echoes - (saved.kind === 'loaded' ? saved.game.echoes : 0);
}

function quitButton(): HTMLElement {
  const lost = unsavedEchoes();
  return h('button', { class: 'wide', key: 'title', onClick: showTitle }, h('span', {}, 'Quit to title'),
    h('span', { class: 'dim' }, lost > 0 ? `Loses ${formatEchoes(lost)}` : 'Goes back to your last save'));
}

/** For a tab that still plays a run after another tab has ended it. */
function showEnded(): void {
  openMenu(() => ({
    title: 'This run has ended', onClose: showTitle,
    body: [
      h('p', {}, 'You ended it in another tab, and its echoes are stored. Nothing you do here can be saved.'),
      h('button', { class: 'wide primary', key: 'title', onClick: showTitle }, 'Back to the title'),
    ],
  }));
}

function moveJoypad(): void {
  stick.release(); // A finger can still rest where the joypad was.
  switchSide(store);
  menu.refresh();
}

/** Brings the joypad back, or lets it step back for a player who steers by touching the game. */
function useJoypad(on: boolean): void {
  stick.release();
  steer.forgetHabit();
  const isFirst = setJoypadAway(store, !on);
  if (isFirst && !on) toast.hint('Tap the small joypad to get it back', 4);
}

function showPause(): void {
  if (hasEnded(store, game)) { showEnded(); return; }
  openMenu(() => ({
    title: 'Paused', onClose: closeMenu,
    body: [
      h('button', { class: 'wide primary', key: 'resume', onClick: closeMenu }, 'Resume'),
      h('button', { class: 'wide', key: 'controls', onClick: () => openMenu(() => controlsView(showPause)) }, 'Controls'),
      h('button', { class: 'wide', key: 'sound', onClick: () => { sound.setMuted(!sound.muted); menu.refresh(); } },
        h('span', {}, 'Sound'), h('span', { class: 'price' }, sound.muted ? 'Off' : 'On')),
      usesTouch()
        ? h('button', { class: 'wide', key: 'side', onClick: moveJoypad },
          h('span', {}, 'Joypad'), h('span', { class: 'price' }, joypadSide() === 'left' ? 'Left' : 'Right'))
        : null,
      usesTouch()
        ? h('button', { class: 'wide', key: 'steering', onClick: () => { useJoypad(joypadIsAway()); menu.refresh(); } },
          h('span', {}, 'Steer with'), h('span', { class: 'price' }, joypadIsAway() ? 'Touches on the game' : 'The joypad'))
        : null,
      h('div', { class: 'pair' },
        h('button', { key: 'zoom-out', onClick: () => { zoomBy(1 / ZOOM_STEP); menu.refresh(); } }, 'Zoom out'),
        h('span', { class: 'dim' }, `${Math.round(scene.zoomInUse(game) * 100)}%`),
        h('button', { key: 'zoom-in', onClick: () => { zoomBy(ZOOM_STEP); menu.refresh(); } }, 'Zoom in')),
      h('button', { class: 'wide', key: 'scuttle', onClick: confirmScuttle }, h('span', {}, 'Scuttle the rig'),
        h('span', { class: 'dim' }, game.echoes > 0 ? 'Lets you end the run' : 'You have no echoes yet')),
      quitButton(),
    ],
  }));
}

function showWreck(cause: WreckCause): void {
  if (hasEnded(store, game)) { showEnded(); return; }
  const unsaved = unsavedEchoes();
  openMenu(() => ({
    title: 'Rig lost',
    body: [
      h('p', {}, WRECK_TEXT[cause]),
      h('p', { class: 'dim' }, `You reached ${formatInt(game.deepestRow * 5)} m and found ${game.echoes > 0 ? formatEchoes(game.echoes) : 'no echoes'} in this run.`),
      h('button', { class: 'wide primary', key: 'load', onClick: continueSaved }, h('span', {}, 'Load last save'),
        unsaved > 0 ? h('span', { class: 'dim' }, `Loses ${formatEchoes(unsaved)}`) : null),
      game.echoes > 0
        ? h('button', { class: 'wide', key: 'end', onClick: () => confirmEnd(cause) }, h('span', {}, 'End this run'),
          h('span', { class: 'dim' }, `Keep ${formatEchoes(game.echoes)} and start over`))
        : null,
      quitButton(),
    ],
  }));
}

function confirmScuttle(): void {
  openMenu(() => ({
    title: 'Scuttle the rig?', onClose: showPause,
    body: [
      h('p', {}, game.echoes > 0
        ? `This blows up the rig where it stands. You can then load your last save, or end the run for good and keep ${formatEchoes(game.echoes)}.`
        : 'This blows up the rig where it stands. You have found no echoes in this run, so there is nothing to keep. You can only go back to your last save.'),
      h('button', { class: 'wide primary', key: 'keep', onClick: closeMenu }, 'Keep driving'),
      h('button', { class: 'wide', key: 'scuttle', onClick: () => { closeMenu(); wreck(game, 'scuttle'); } }, 'Scuttle the rig'),
    ],
  }));
}

function confirmEnd(cause: WreckCause): void {
  openMenu(() => ({
    title: 'End this run for good?', onClose: () => showWreck(cause),
    body: [
      h('p', {}, `You keep ${formatEchoes(game.echoes)} and your permanent upgrades. Your save is erased, with the rig, the cash, and everything you built. You cannot undo this.`),
      h('button', { class: 'wide primary', key: 'back', onClick: () => showWreck(cause) }, 'Go back'),
      h('button', { class: 'wide', key: 'end', onClick: () => endRun(cause) }, 'End the run'),
    ],
  }));
}

function endRun(cause: WreckCause): void {
  if (cashIn(store, game)) { showPerks(); return; }
  openMenu(() => ({
    title: 'Echoes not stored',
    body: [
      h('p', {}, 'The browser refused to store your echoes, so nothing was erased. Check that this site may keep data, then try again.'),
      h('button', { class: 'wide primary', key: 'back', onClick: () => showWreck(cause) }, 'Go back'),
    ],
  }));
}

function showPerks(): void {
  phase = 'title';
  hud.show(false);
  openMenu(() => perksView({ store, sound, refresh: () => menu.refresh(), start: confirmNew, close: showTitle }));
}

function showEnding(page = 0): void {
  const last = page >= ENDING.length - 1;
  openMenu(() => ({
    title: last ? 'The claim is empty' : 'Under the crystal',
    body: [
      h('p', {}, ENDING[page] ?? ''),
      last ? h('p', { class: 'dim' }, 'Thank you for playing. You can keep digging for as long as you like.') : null,
      h('button', { class: 'wide primary', key: `next${page}`, onClick: last ? goHome : () => showEnding(page + 1) }, last ? 'Head home' : 'Next'),
    ],
  }));
}

/** The ending takes the rig back to town and saves, so the win cannot be lost on the way up. */
function goHome(): void {
  placeRig(game, WORLD.spawnX, -RIG.halfHeight - 0.02);
  game.rig.fuel = maxFuel(game);
  scene.snapTo(game);
  save();
  closeMenu();
}

function travelTo(outpost: Outpost): void {
  // Saving on the surface side of every trip keeps the haul, and never saves a rig that is in trouble below.
  if (game.rig.y < 0) save();
  if (!travel(game, outpost)) return;
  if (game.rig.y < 0) save();
  scene.snapTo(game);
  menu.ignoreSecondClick(); // It would travel straight back.
}

function gateView(): MenuView {
  return {
    title: 'Outposts', onClose: closeMenu,
    body: [...game.outposts].sort((a, b) => b.row - a.row).map((o, i) =>
      h('button', { class: i === 0 ? 'wide primary' : 'wide', key: `outpost-${o.x}-${o.row}`, onClick: () => { closeMenu(); travelTo(o); } },
        h('span', {}, `Outpost at ${formatInt(outpostMeters(o))}\u00a0m`), h('span', { class: 'dim' }, `${pick(STRATA, stratumIndexAt(o.row)).name}, ${outpostSide(o)}`))),
  };
}

function useGate(gate: Gate): void {
  if (gate.kind === 'outpost') { travelTo(gate.outpost); return; }
  const [only, ...others] = game.outposts;
  if (only && others.length === 0) travelTo(only);
  else openMenu(gateView);
}

function gateEntry(gate: Gate): Entry {
  if (gate.kind === 'outpost') return { prompt: 'go up to town', label: 'Town', icon: 'up' };
  const [only, ...others] = game.outposts;
  if (!only || others.length > 0) return { prompt: 'choose an outpost', label: 'Outposts', icon: 'down' };
  const depth = `${formatInt(outpostMeters(only))} m`;
  return { prompt: `go to your outpost at ${depth}`, label: `Outpost, ${depth}`, icon: 'down' };
}

const buildingEntry = (b: Building): Entry => ({ prompt: b.prompt, label: b.name, icon: 'door' });

function dock(): void {
  const gate = gateAt(game);
  if (gate) { useGate(gate); return; }
  const building = nearBuilding(game);
  if (!building) return;
  sound.click();
  if (hasEnded(store, game)) { showEnded(); return; }
  save();
  const hooks = {
    game,
    sound,
    refresh: () => menu.refresh(),
    close: () => { save(); closeMenu(); },
    save,
    hiddenLight: () => scene.hiddenLight(game),
    showAllLight: () => {
      scene.showAllLight(game);
      keepZoom();
      menu.ignoreSecondClick(); // The button goes away, and another one can take its place.
    },
  };
  openMenu(() => shopView(building.id, hooks));
}

function onCommand(command: Command): void {
  sound.start();
  switch (command.kind) {
    case 'dock': dock(); return;
    case 'cargo': openMenu(() => cargoView(game, () => menu.refresh(), closeMenu)); return;
    case 'pause': showPause(); return;
    case 'mute':
      sound.setMuted(!sound.muted);
      toast.show(sound.muted ? 'Sound off' : 'Sound on');
      return;
    case 'zoom': zoomBy(command.closer ? ZOOM_STEP : 1 / ZOOM_STEP); return;
    case 'item': useItem(game, command.id); return;
    default: {
      const _exhaustive: never = command;
      return _exhaustive;
    }
  }
}

function drainEvents(): void {
  for (const event of game.events) {
    fx.onEvent(event);
    fx.onRigEvent(game, event);
    sound.onEvent(event);
    switch (event.kind) {
      case 'radio': radio.push(event.message); break;
      case 'itemRefused': toast.show(event.reason); break;
      case 'keeperFell': endingTimer = 6; break;
      case 'wrecked':
        phase = 'wrecked';
        wreckTimer = 1.7;
        break;
      default: break;
    }
  }
  game.events.length = 0;
}

let last = performance.now();
let owed = 0;

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const running = phase === 'playing' && !menu.isOpen;

  if (running) {
    const { action, grounded, vy } = game.rig;
    input.pointer = steer.update(scene.rigOnScreen(game), { isDigging: action.kind === 'digging', isStanding: grounded, isFalling: !grounded && vy > 0 }, dt);
    owed += dt;
    while (owed >= STEP && game.status.kind === 'active') {
      step(game, input.controls, STEP);
      owed -= STEP;
    }
    if (game.status.kind !== 'active') owed = 0;
    if (game.tremorLeft > 0) fx.addShake(dt * 0.9);
    drainEvents();
    fx.emitRigTrail(game, dt);
    radio.update(dt);
    if (endingTimer > 0) {
      endingTimer -= dt;
      if (endingTimer <= 0) showEnding();
    }
  }
  if (phase === 'wrecked' && wreckTimer > 0) {
    wreckTimer -= dt;
    if (wreckTimer <= 0 && game.status.kind === 'wrecked') showWreck(game.status.cause);
  }
  if (!menu.isOpen) fx.step(dt);
  toast.update(dt);

  const near = running ? nearBuilding(game) : null;
  scene.draw(game, fx, now / 1000, dt, near?.id ?? null, phase !== 'playing');
  const gate = running ? gateAt(game) : null;
  const entry = gate ? gateEntry(gate) : near && buildingEntry(near);
  hud.update(game, entry, dt);
  corner.offer(entry);
  sound.update(running ? game : null, running && game.rig.fuel / maxFuel(game) < LOW_FRACTION);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  scene.resize();
  if (way !== screenWay()) steer.release(); // The rig is somewhere else on the screen now, but the finger is not.
  way = screenWay();
  scene.zoom = zooms[way];
  menu.refresh(); // The menus tell how much the screen shows.
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && phase === 'playing' && !menu.isOpen) showPause();
});
// Phones allow sound only once a finger lifts, and can stop it while the game is in the background.
window.addEventListener('pointerup', () => sound.start());

scene.snapTo(game);
showTitle();
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  // Lets the browser console inspect and change the running game during development.
  Object.assign(window, { dev: { get game() { return game; }, begin, showEnding, rigOnScreen: () => scene.rigOnScreen(game) } });
}
