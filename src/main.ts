import { LOW_FRACTION } from './config';
import { BUILDINGS, type Building } from './data/buildings';
import { ENDING } from './data/radio';
import { STRATA, stratumIndexAt } from './data/strata';
import { Effects } from './render/fx';
import { Scene } from './render/scene';
import { Input, type Command } from './input';
import { Sound } from './audio/audio';
import { checkAchievements, watchGame, type Watch } from './sim/achievements';
import { startRadio, step, useItem } from './sim/game';
import { openGearJobs } from './sim/gear';
import { FuelWatch, type FuelNews } from './sim/home';
import { gateAt, outpostMeters, outpostSide, travel, type Gate, type Outpost } from './sim/outposts';
import { rideHome } from './sim/rig';
import { cashIn, dropEndedSave, hasEnded, loadProfile } from './sim/profile';
import { hasSave, holdsSave, loadGame, saveGame, takeSave } from './sim/save';
import { createGame, maxFuel, wreck, type Game, type GameEvent, type WreckCause } from './sim/state';
import { AchievementBanner, achievementsButton, achievementsView, noticesView } from './ui/achievements';
import { byId, h } from './ui/dom';
import { Hud, RadioPanel, Toast, TOAST_SECONDS } from './ui/hud';
import { MenuHost, type MenuView } from './ui/menu';
import { perksView } from './ui/perks';
import { cargoView, shopView } from './ui/shops';
import { Corner } from './ui/corner';
import { Steer, STILL_REACHES } from './ui/steer';
import { Stick, type Entry } from './ui/stick';
import { joypadIsAway, joypadSide, loadJoypad, loadSide, setJoypadAway, switchSide, usesTouch, watchTouch } from './ui/touch';
import { loadZooms, saveZooms, screenWay, watchZoom, ZOOM_STEP } from './ui/zoom';
import { formatEchoes, formatInt, formatMeters, formatTime, pick } from './util';

const STEP = 1 / 120;

/** Each of these saves the run at once. While nothing happens, it saves every SAVE_EVERY seconds. */
const SAVED_EVENTS: ReadonlySet<GameEvent['kind']> = new Set(['dug', 'itemUsed', 'hurt', 'explosion', 'tremor', 'job', 'radio']);
const SAVE_EVERY = 1;
/** Seconds between two looks at the way home, and before the first, so that a rig can get going again. */
const LOOK_EVERY = 0.25;
const FIRST_LOOK = 1;
/** A dig that the rig refuses this many seconds after the last one is a new try, and the game says why again. */
const NEW_TRY = 0.5;
/** Seconds between the fall of the Keeper and the ending. */
const ENDING_DELAY = 6;

const WRECK_TEXT: Readonly<Record<WreckCause, string>> = {
  fuel: 'The tank ran dry. The air pump stopped a minute later.',
  fall: 'You hit the ground too fast. Brake with the thrusters before you land.',
  magma: 'The magma ate through the hull. Cooling cuts the damage.',
  gas: 'A gas pocket went off against the hull. Watch for faint bubbles in the ground.',
  keeper: 'The Keeper broke the rig apart.',
  scuttle: 'You blew up the rig yourself. It was a clean job.',
};

const FUEL_TEXT: Readonly<Record<FuelNews, string>> = {
  turnBack: 'Turn back now. The way home needs this fuel.',
  low: 'Fuel is low. An empty tank below ground ends the run.',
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
const banner = new AchievementBanner(() => sound.unlock());

let game: Game = createGame(20260);
let watch: Watch | null = null;
let phase: Phase = 'title';
let wreckTimer = 0;
let afterWreck: () => void = showTitle;
let endingTimer = 0;
let saveIn = SAVE_EVERY;
/** Whether the player knows that the browser refuses to store the run. */
let toldRefused = false;
let fuelWatch = new FuelWatch();
let lookIn = 0;
/** Seconds since the rig last refused a dig. While a key is down, it does so at every step. */
let refusedAgo = Infinity;
/** Tells this page from the same game in another tab. */
const page = String(Math.random());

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
  isNearJoypad: (at) => stick.isNear(at),
  isJoypadAway: joypadIsAway,
  isSecondClick: () => menu.isSecondClick(),
  canEnter: () => corner.canEnter,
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
  if (next.seed !== game.seed) banner.empty();
  game = next;
  takeSave(store, page);
  const watched = watchGame(store, game, page);
  watch = watched.watch;
  banner.addEarlier(watched.earlier.length);
  saveIn = SAVE_EVERY;
  fuelWatch = new FuelWatch();
  lookIn = FIRST_LOOK;
  refusedAgo = Infinity;
  endingTimer = game.endingDue ? ENDING_DELAY : 0;
  phase = 'playing';
  fx.clear();
  radio.clear();
  hud.start(game);
  hud.show(true);
  menu.close();
  scene.snapTo(game);
}

/** Whether the run has ended or goes on in another tab. The save may hold something newer then. */
const isTaken = (): boolean => hasEnded(store, game) || !holdsSave(store, page);
/** What happened since the last frame has to count first, or a reload would forget it. */
function save(): boolean {
  drainEvents();
  return !isTaken() && saveGame(store, game);
}

/** Saves while the game runs. If the browser refuses, the player hears it once and not at every step. */
function autosave(): void {
  saveIn = SAVE_EVERY;
  if (isTaken()) { showTaken(); return; }
  const stored = saveGame(store, game);
  if (!stored && !toldRefused) toast.show('Not saved. The browser refused to store your run.');
  toldRefused = !stored;
}

function startNew(): void {
  sound.start();
  begin(createGame(newSeed(), loadProfile(store).perks));
  startRadio(game);
  autosave();
}

function continueSaved(): void {
  sound.start();
  dropEndedSave(store);
  const result = loadGame(store);
  switch (result.kind) {
    case 'loaded': {
      begin(result.game);
      const { rig, status } = game;
      const waits = rig.grounded && rig.y <= 0 && rig.action.kind === 'free';
      if (result.oldRules) showNewRule();
      // In the middle of a trip, the player gets to look around before the rig moves on.
      else if (!waits && status.kind === 'active') showPause();
      return;
    }
    case 'none': showEndedElsewhere(); return;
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

/** For a run from when a lost rig came back. The next save has the new format, so this shows once. */
function showNewRule(): void {
  openMenu(() => ({
    title: 'New rule', onClose: closeMenu,
    body: [
      h('p', {}, 'Losing the rig now ends the run for good. You can no longer go back to your last save. Your echoes stay.'),
      h('p', {}, 'In return, the game saves at every step. You can close the page anywhere and go on from there later.'),
      h('button', { class: 'wide primary', key: 'ok', onClick: closeMenu }, 'Go on'),
    ],
  }));
}

/** For a title that still offers a run after another tab has ended it. */
function showEndedElsewhere(): void {
  openMenu(() => ({
    title: 'This run has ended', onClose: showTitle,
    body: [
      h('p', {}, 'It ended in another tab, and its echoes are stored.'),
      h('button', { class: 'wide primary', key: 'title', onClick: showTitle }, 'Back to the title'),
    ],
  }));
}

function confirmNew(): void {
  if (!hasSave(store)) { startNew(); return; }
  const saved = loadGame(store);
  const echoes = saved.kind === 'loaded' ? saved.game.echoes : 0;
  openMenu(() => ({
    title: 'Replace your save?', onClose: showTitle,
    body: [
      h('p', {}, 'A run waits for you. There is one save slot, so a new game erases that run for good.'),
      echoes > 0 ? h('p', { class: 'bad' }, `You also lose its ${formatEchoes(echoes)}. To keep ${echoes === 1 ? 'it' : 'them'}, continue that run and scuttle the rig from the pause menu.`) : null,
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
            ...row('Hold below it', 'Dig down. Press right below the rig while it stands, and hold until the ring is full. If the ring is dashed, lift and press again'),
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

/** Opens the board over a menu. Closing it goes back to that menu. */
const boardButton = (back: () => void): HTMLElement =>
  achievementsButton(store, () => openMenu(() => achievementsView(store, back)));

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
      boardButton(showTitle),
      h('button', { class: 'wide', key: 'controls', onClick: () => openMenu(() => controlsView(showTitle)) }, 'Controls'),
    ],
  }));
}

/** For a tab that still shows a run after another tab has ended it or gone on with it. */
function showTaken(): void {
  const ended = hasEnded(store, game);
  openMenu(() => ({
    title: ended ? 'This run has ended' : 'Open in another tab', onClose: showTitle,
    body: [
      h('p', {}, `${ended ? 'It ended in another tab, and its echoes are stored.' : 'You opened the game in another tab, and only that one saves.'} Nothing you do here can be saved.`),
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
  if (!on) steer.joypadLeft();
  const isFirst = setJoypadAway(store, !on);
  if (isFirst && !on) toast.hint('Tap the small joypad to get it back', STILL_REACHES);
}

function showPause(): void {
  if (isTaken()) { showTaken(); return; }
  const saved = save();
  openMenu(() => ({
    title: 'Paused', onClose: closeMenu,
    body: [
      h('p', { class: saved ? 'dim' : 'bad' }, saved
        ? 'Saved just now. You can close the page and go on from here later.'
        : 'Not saved. The browser refused to store your run. Check that this site may keep data.'),
      h('button', { class: 'wide primary', key: 'resume', onClick: closeMenu }, 'Resume'),
      // A phone held sideways shows only about three buttons without scrolling, so this one comes early.
      h('button', { class: 'wide', key: 'title', onClick: showTitle }, h('span', {}, saved ? 'Save and quit' : 'Quit without saving'),
        saved ? h('span', { class: 'dim' }, 'Your run waits for you') : null),
      boardButton(showPause),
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
        h('span', { class: 'dim' }, game.echoes > 0 ? `Ends the run, keeps ${formatEchoes(game.echoes)}` : 'Ends the run')),
      ...gearGoals(),
    ],
  }));
}

/** Below ground nothing else shows how the equipment jobs go. They come last, so every button keeps its place. */
function gearGoals(): readonly HTMLElement[] {
  const open = openGearJobs(game);
  if (open.length === 0) return [];
  return [
    h('h3', {}, 'Jobs for your equipment'),
    h('div', { class: 'goals' }, ...open.map(({ title, progress }) => h('div', {}, h('span', {}, title), h('span', { class: 'dim' }, progress)))),
  ];
}

/** The run ends at the moment the rig is lost, not when the menu about it opens. */
function loseRig(cause: WreckCause): void {
  phase = 'wrecked';
  steer.release(); // The marks would stay on the screen until the menu opens.
  wreckTimer = 1.7;
  const taken = isTaken();
  afterWreck = taken ? showTaken : () => showWreck(cause);
  if (!taken) cashIn(store, game);
}

function showWreck(cause: WreckCause): void {
  // This does nothing if the echoes went to the profile when the rig was lost.
  if (!cashIn(store, game)) {
    openMenu(() => ({
      title: 'Echoes not stored',
      body: [
        h('p', {}, `The browser refused to store the end of this run and its ${formatEchoes(game.echoes)}, so nothing was erased. Check that this site may keep data, then try again.`),
        h('button', { class: 'wide primary', key: 'retry', onClick: () => showWreck(cause) }, 'Try again'),
      ],
    }));
    return;
  }
  const canSpend = loadProfile(store).echoes > 0;
  const unseen = banner.empty();
  openMenu(() => ({
    title: 'Rig lost',
    body: [
      h('p', {}, `${WRECK_TEXT[cause]} This run is over. The cash, the equipment, and the cargo are gone. Your echoes stay.`),
      h('dl', { class: 'stats' },
        h('dt', {}, 'Deepest point'), h('dd', {}, `${formatInt(game.deepestRow * 5)} m`),
        h('dt', {}, 'Time played'), h('dd', {}, formatTime(game.playTime)),
        h('dt', {}, 'Echoes kept'), h('dd', {}, formatInt(game.echoes))),
      canSpend ? h('button', { class: 'wide primary', key: 'perks', onClick: showPerks }, 'Permanent upgrades') : null,
      h('button', { class: canSpend ? 'wide' : 'wide primary', key: 'new', onClick: confirmNew }, 'Start a new run'),
      h('button', { class: 'wide', key: 'title', onClick: showTitle }, 'Back to the title'),
      // Last, because a small phone would scroll past the reason to get to the main button otherwise.
      noticesView(unseen),
    ],
  }));
}

function confirmScuttle(): void {
  openMenu(() => ({
    title: 'Scuttle the rig?', onClose: showPause,
    body: [
      h('p', {}, `This blows up the rig and ends the run for good, with the cash and everything you built. You keep ${game.echoes > 0 ? formatEchoes(game.echoes) : 'no echoes, because you have found none'}. You cannot undo this.`),
      h('button', { class: 'wide primary', key: 'keep', onClick: closeMenu }, 'Keep driving'),
      // The events are drained at once, so the run is over even if the page closes before the next frame.
      h('button', { class: 'wide', key: 'scuttle', onClick: () => { closeMenu(); wreck(game, 'scuttle'); drainEvents(); } }, 'Scuttle the rig'),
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
  rideHome(game);
  game.rig.fuel = maxFuel(game);
  game.endingDue = false;
  scene.snapTo(game);
  save();
  closeMenu();
}

function travelTo(outpost: Outpost): void {
  if (!travel(game, outpost)) return;
  save();
  scene.snapTo(game);
  menu.ignoreSecondClick(); // It would travel straight back.
}

function gateView(): MenuView {
  return {
    title: 'Outposts', onClose: closeMenu,
    body: [...game.outposts].sort((a, b) => b.row - a.row).map((o, i) =>
      h('button', { class: i === 0 ? 'wide primary' : 'wide', key: `outpost-${o.x}-${o.row}`, onClick: () => { closeMenu(); travelTo(o); } },
        h('span', {}, `Outpost at ${formatMeters(outpostMeters(o))}`), h('span', { class: 'dim' }, `${pick(STRATA, stratumIndexAt(o.row)).name}, ${outpostSide(o)}`))),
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
  return { prompt: `go to your outpost at ${formatInt(outpostMeters(only))} m`, label: 'Outpost', icon: 'down' };
}

const buildingEntry = (b: Building): Entry => ({ prompt: b.prompt, label: b.name, icon: 'door' });

function dock(): void {
  const gate = gateAt(game);
  if (gate) { useGate(gate); return; }
  const building = nearBuilding(game);
  if (!building) return;
  sound.click();
  if (isTaken()) { showTaken(); return; }
  const hooks = {
    game,
    sound,
    refresh: refreshAndSave,
    close: () => { save(); closeMenu(); },
    save,
    achievementsButton: () => boardButton(open),
    hiddenLight: () => scene.hiddenLight(game),
    showAllLight: () => {
      scene.showAllLight(game);
      keepZoom();
      menu.ignoreSecondClick(); // The button goes away, and another one can take its place.
    },
  };
  const open = (): void => openMenu(() => shopView(building.id, hooks));
  open();
  save(); // After the menu, because reading the job board can post new jobs.
}

/** For menus that change the run, such as a shop. */
function refreshAndSave(): void {
  menu.refresh();
  save();
}

function onCommand(command: Command): void {
  sound.start();
  switch (command.kind) {
    case 'dock': dock(); return;
    case 'cargo': openMenu(() => cargoView(game, refreshAndSave, closeMenu)); return;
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

function warnAboutFuel(dt: number): void {
  lookIn -= dt;
  // This would take the place of the message that says why the rig does not dig.
  if (lookIn > 0 || refusedAgo < TOAST_SECONDS) return;
  lookIn = LOOK_EVERY;
  const news = fuelWatch.look(game);
  if (news) toast.show(FUEL_TEXT[news]);
}

/** Shows and plays what happened. Returns whether any of it has to be saved at once. */
function drainEvents(): boolean {
  // First, because a lost rig ends the run below, and an ended run unlocks nothing more.
  if (watch) banner.add(checkAchievements(store, game, watch));
  const changed = game.events.some((event) => SAVED_EVENTS.has(event.kind));
  for (const event of game.events) {
    fx.onEvent(event);
    fx.onRigEvent(game, event);
    sound.onEvent(event);
    switch (event.kind) {
      case 'radio': radio.push(event.message); break;
      case 'itemRefused': toast.show(event.reason); break;
      case 'digRefused':
        if (refusedAgo > NEW_TRY) toast.show('Not enough fuel to dig. Fill up first.');
        refusedAgo = 0;
        break;
      case 'hurt': if (event.cause === 'fall') toast.show('Hard landing. Fly up to brake before you touch the ground.'); break;
      case 'keeperFell': endingTimer = ENDING_DELAY; break;
      case 'wrecked': loseRig(event.cause); break;
      default: break;
    }
  }
  game.events.length = 0;
  return changed;
}

let last = performance.now();
let owed = 0;

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const running = phase === 'playing' && !menu.isOpen;

  if (running) {
    const { action, grounded, vy } = game.rig;
    input.pointer = steer.update(scene.rigOnScreen(game), { isDigging: action.kind === 'digging', isStanding: grounded, fallSpeed: grounded ? 0 : Math.max(0, vy) }, dt);
    owed += dt;
    while (owed >= STEP && game.status.kind === 'active') {
      step(game, input.controls, STEP);
      owed -= STEP;
    }
    if (game.status.kind !== 'active') owed = 0;
    if (game.tremorLeft > 0) fx.addShake(dt * 0.9);
    saveIn -= dt;
    refusedAgo += dt;
    if ((drainEvents() || saveIn <= 0) && game.status.kind === 'active') autosave();
    warnAboutFuel(dt);
    fx.emitRigTrail(game, dt);
    radio.update(dt);
    if (endingTimer > 0) {
      endingTimer -= dt;
      if (endingTimer <= 0) showEnding();
    }
  }
  if (phase === 'wrecked' && wreckTimer > 0) {
    wreckTimer -= dt;
    if (wreckTimer <= 0) afterWreck();
  }
  if (!menu.isOpen) fx.step(dt);
  toast.update(dt);

  const near = running ? nearBuilding(game) : null;
  scene.draw(game, fx, now / 1000, dt, near?.id ?? null, phase !== 'playing');
  const gate = running ? gateAt(game) : null;
  const entry = gate ? gateEntry(gate) : near && buildingEntry(near);
  hud.update(game, entry, dt);
  corner.offer(entry);
  // Comes after everything that it makes room for.
  banner.update(dt, !menu.isOpen);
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
/**
 * The page may never come back once it is hidden, so this is the last sure moment to save. A window that only
 * loses the focus stays in view, but the keys no longer reach the rig. Often several of these events come together.
 */
function leavePage(): void {
  if (phase !== 'playing') return;
  if (menu.isOpen) save();
  else showPause(); // It saves too.
}
document.addEventListener('visibilitychange', () => { if (document.hidden) leavePage(); });
window.addEventListener('pagehide', leavePage);
window.addEventListener('blur', leavePage);
// Phones allow sound only once a finger lifts, and can stop it while the game is in the background.
window.addEventListener('pointerup', () => sound.start());

scene.snapTo(game);
showTitle();
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  // Lets the browser console inspect and change the running game during development.
  Object.assign(window, { dev: { get game() { return game; }, begin, showEnding, showTitle, rigOnScreen: () => scene.rigOnScreen(game) } });
}
