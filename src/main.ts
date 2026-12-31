import { FLIP, LOW_FRACTION } from './config';
import { openedByWin, type AugmentId } from './data/augments';
import { BOSS_KINDS, BOSS_NAMES, bossKind, bossName, bossPay, bossTitle, fallenBefore, isReturn, numberOf, strengthOf, type BossKind } from './data/bosses';
import { BUILDINGS, type Building } from './data/buildings';
import { layerAt, MAPS } from './data/maps';
import { bringsFinish, STONE_FINISH } from './data/finish';
import { hasMove, movesFrom, type MoveId } from './data/moves';
import { bossStory, STORY_TITLES } from './data/stories';
import { Effects } from './render/fx';
import { Scene } from './render/scene';
import { Input, type Command } from './input';
import { Sound } from './audio/audio';
import { checkAchievements, watchGame, type Watch } from './sim/achievements';
import { isInArena } from './sim/arena';
import { rulesOf } from './sim/augments';
import { canMove } from './sim/augments/level';
import { canDrillBoss, isOverGlass } from './sim/boss';
import { askCut } from './sim/cut';
import { askFlip } from './sim/flip';
import { heardRadio, newsInFight, resumeRadio, startRadio, step, useItem } from './sim/game';
import { openGearJobs } from './sim/gear';
import { FuelWatch, type FuelNews } from './sim/home';
import { metBosses, noteMeeting, type Met } from './sim/met';
import { gateAt, outpostMeters, outpostSide, travel, type Gate, type Outpost } from './sim/outposts';
import { practiceGame } from './sim/practice';
import { rideHome } from './sim/rig';
import { bringable, cashIn, dropEndedSave, finishOf, hasEnded, isMapOpen, loadProfile, newRun, nextMap, PROFILE_KEY, saveProfile, withWin, type Profile } from './sim/profile';
import { hasSave, holdsSave, loadGame, saveGame, takeSave } from './sim/save';
import { bossEchoes, createGame, forgetPresses, keptEchoes, maxFuel, NO_INPUT, wreck, type Game, type GameEvent, type WreckCause } from './sim/state';
import { lastStored, leaveRun, noteOf } from './sim/transfer';
import { forgetWin, loadWin, type Win } from './sim/win';
import { AchievementBanner, achievementsButton, achievementsView, noticesView, type Notice } from './ui/achievements';
import { partName } from './ui/augments';
import { bringView, firstToBring } from './ui/bring';
import { byId, h, isField } from './ui/dom';
import { showFeedback, type EndedRun } from './ui/feedback';
import { Hud, RadioPanel, Toast, TOAST_SECONDS } from './ui/hud';
import { mapsView, openCard, type MapChoice } from './ui/maps';
import { MenuHost, type MenuView } from './ui/menu';
import { Moves } from './ui/moves';
import { perksView } from './ui/perks';
import { everyBoss, isAgain, metAs, practiceBoss, practiceStore, practiceView, settled, type LastTry, type Practice, type PracticeChoice } from './ui/practice';
import { cargoView, shopView } from './ui/shops';
import { Corner } from './ui/corner';
import { shieldText } from './ui/shield';
import { hasLinkedSave, isTestPage, openPage, slotFor, takeLinkedSave } from './ui/slot';
import { Steer, STILL_REACHES } from './ui/steer';
import { Stick, type Entry } from './ui/stick';
import { joypadIsAway, joypadSide, loadJoypad, loadSide, setJoypadAway, switchSide, usesTouch, watchTouch } from './ui/touch';
import { openSave, showExport, type TransferHooks } from './ui/transfer';
import { HINT_SECONDS, turnHint, turnHintWasRead, turnHintWasSeen, type TurnHint } from './ui/turnHint';
import { loadZooms, saveZooms, screenWay, watchZoom, ZOOM_STEP } from './ui/zoom';
import { formatEchoes, formatInt, formatMeters, formatTime } from './util';

const STEP = 1 / 120;

/** Each of these saves the run at once. While nothing happens, it saves every SAVE_EVERY seconds. */
const SAVED_EVENTS: ReadonlySet<GameEvent['kind']> = new Set(['dug', 'augment', 'slam', 'cut', 'turned', 'itemUsed', 'hurt', 'explosion', 'burst', 'caveIn', 'tremor', 'job', 'radio']);
const SAVE_EVERY = 1;
/** Seconds between two looks at the way home, and before the first, so that a rig can get going again. */
const LOOK_EVERY = 0.25;
const FIRST_LOOK = 1;
/** A dig that the rig refuses this many seconds after the last one is a new try, and the game says why again. */
const NEW_TRY = 0.5;
/** Seconds between the fall of the boss and its story, and between the loss of the rig and the menu about it. */
const STORY_DELAY = 6;
const WRECK_DELAY = 1.7;
const PRACTICE_DELAY = 3;

const WRECK_TEXT: Readonly<Record<WreckCause, string>> = {
  fuel: 'The tank ran dry. The air pump stopped a minute later.',
  fall: 'You hit the ground too fast. Brake with the thrusters before you land.',
  magma: 'The magma ate through the hull.',
  gas: 'A gas pocket went off against the hull. Watch for faint bubbles in the ground.',
  keeper: 'The Keeper broke the rig apart.',
  choir: 'The Choir shook the rig to pieces.',
  listener: 'The Listener heard you, and you were still there when it came.',
  hum: 'The Listener came for the hum of your engine. It does that after two silent pauses, and often right after it came for a noise. Get out of all that turns red.',
  vise: 'The jaws of the Vise closed on the rig. When light falls into the chamber, fly to the rows of the white light.',
  tooth: 'A tooth that the Vise spat out went through the hull. A red line shows the row before it flies.',
  hinge: 'The hinge of the Vise burned through the hull. Back away from it when it glows red.',
  understudy: 'The Understudy hit the rig with all of its weight. Keep away from its glowing plate, and get off its belly when it rattles.',
  rocks: 'A rock that the Understudy shook loose went through the hull. Dust shows where they fall. Go where there is none.',
  dash: 'The Understudy shot over the rig and tore rocks loose on its way. No dust warns you of those. When it rolls back, get behind it.',
  bomb: 'A charge of the Understudy went off next to the rig. It takes a second from when it lies on the ground.',
  scuttle: 'You blew up the rig yourself. It was a clean job.',
};

const FUEL_TEXT: Readonly<Record<FuelNews, string>> = {
  turnBack: 'Turn back now. The way home needs this fuel.',
  low: 'Fuel is low. An empty tank below ground ends the run.',
};

/** After a win the rig still drives, but nothing counts anymore. */
type Phase = 'title' | 'playing' | 'won' | 'wrecked';

const canvas = byId('game');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('#game must be a canvas');

/** Whether this page runs on the slot for test saves. */
const isTest = isTestPage(window.location.search);
/** Whether new runs have augments. Players get them once all of them are there. Until then, only the page for test saves does. */
const hasAugments = isTest;
const realStore = slotFor(isTest);
/** The boss that the address asks to practice against, or null. */
const asked = practiceBoss(window.location.search);
/** What the player practices, or null in the real game. */
let practice: Practice | null = asked === null ? null : { map: asked, strength: null, wanted: null, isOwnRig: false, wins: loadProfile(realStore).bossesBeaten, leave: () => openPage(isTest) };
/** Where the run and the driver are. Practice has a store in memory, so nothing of it can get into the real one. */
let store = practice === null ? realStore : practiceStore(realStore);
const zooms = loadZooms(store);
let way = screenWay();
const scene = new Scene(canvas, zooms[way]);
const fx = new Effects();
const sound = new Sound();
const menu = new MenuHost();
const radio = new RadioPanel((message) => heardRadio(game, message));
const toast = new Toast();
const banner = new AchievementBanner(() => sound.unlock());

/** The town behind the title, on the map of this boss. */
const titleGame = (kind: BossKind): Game => createGame(20260, undefined, numberOf(kind, 0));

let game: Game = titleGame('keeper');
let watch: Watch | null = null;
let phase: Phase = 'title';
/** Seconds until the menu opens that comes after a win or a lost rig, or after a win in a run that goes on. */
let endTimer = 0;
let afterEnd: () => void = showTitle;
let saveIn = SAVE_EVERY;
/** The last run that ended on this page. It goes nowhere but into a report, as a test save. */
let lastEnded: EndedRun | null = null;
/** Whether the player knows that the browser refuses to store the run. */
let toldRefused = false;
/** Whether a new game still has to note how far the run was that it replaces. The browser can refuse that at first. */
let replaces = false;
let fuelWatch = new FuelWatch();
let lookIn = 0;
/** Seconds since the rig last refused a dig. While a key is down, it does so at every step. */
let refusedAgo = Infinity;
/** What the page says about this turn of gravity, or null if the player has read it before. */
let turnedHint: TurnHint | null = null;
/** Whether the rig was in the chamber with a boss that fights, in the last frame. */
let isInFight = false;
/** Tells this page from the same game in another tab. */
const page = String(Math.random());

const transfer: TransferHooks = {
  isTest, page, openMenu, refresh: () => menu.refresh(), watchMenu: () => menu.watch(),
  onScreen: () => (phase === 'title' || isTaken() ? null : game),
  arrive: (toTest) => {
    lastEnded = null;
    if (practice === null && toTest === isTest) showStart();
    else openPage(toTest);
  },
};

const newSeed = (): number => Math.floor(Math.random() * 2 ** 31);

watchTouch();
loadSide(store);
loadJoypad(store);
watchZoom(canvas, zoomBy);
const isPlaying = (): boolean => (phase === 'playing' || phase === 'won') && !menu.isOpen;
const input = new Input(isPlaying, onCommand);
const send = (command: Command) => (): void => { if (isPlaying()) onCommand(command); };
const stick = new Stick((asks) => { input.stick.set({ isOn: asks(1).byScreen === true, asks }); }, send({ kind: 'dock' }));
const hud = new Hud({
  onItem: (id) => send({ kind: 'item', id })(),
  onDock: send({ kind: 'dock' }),
  onCargo: send({ kind: 'cargo' }),
  onPause: send({ kind: 'pause' }),
}, stick, new Moves({ onCut: send({ kind: 'cut' }), onFlip: send({ kind: 'flip' }) }, () => menu.isSecondClick()));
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
  forgetPresses(game); // Nobody remembers after a menu that a move was about to begin. A run that goes on from a save opens one too.
  menu.open(render);
}

function closeMenu(): void {
  menu.close();
  sound.click();
}

/** How many bosses the driver has beaten. A run also knows of its own and of the ones before it, if the profile is gone. */
const wins = (): number =>
  (practice === null ? Math.max(withWin(loadProfile(store), game).bossesBeaten, game.beatenBefore) : winsInPractice(practice));

function begin(next: Game): void {
  if (next.seed !== game.seed) banner.empty();
  game = next;
  takeSave(store, page);
  if (practice === null) {
    lastEnded = null;
    const watched = watchGame(store, game, page);
    watch = watched.watch;
    banner.addEarlier(watched.earlier.length);
  }
  game.bossesBeaten = wins();
  scene.finish = finishOf(loadProfile(realStore));
  saveIn = SAVE_EVERY;
  fuelWatch = new FuelWatch();
  lookIn = FIRST_LOOK;
  refusedAgo = Infinity;
  isInFight = false;
  tellOfTurn(false);
  endTimer = game.endingDue ? STORY_DELAY : 0;
  afterEnd = () => showStory(game);
  phase = 'playing';
  fx.clear();
  radio.clear();
  hud.start(game, practice !== null);
  hud.show(true);
  menu.close();
  scene.snapTo(game);
}

/** Whether the run has ended or goes on in another tab. The save may hold something newer then. */
const isTaken = (): boolean => hasEnded(store, game) || !holdsSave(store, page);

function storeRun(): boolean {
  if (replaces) replaces = !leaveRun(store);
  return saveGame(store, game);
}

/** What happened since the last frame has to count first, or a reload would forget it. */
function save(): boolean {
  drainEvents();
  return !isTaken() && storeRun();
}

/** Saves while the game runs. If the browser refuses, the player hears it once and not at every step. */
function autosave(): void {
  saveIn = SAVE_EVERY;
  if (isTaken()) { showTaken(); return; }
  const stored = storeRun();
  if (!stored && !toldRefused) toast.show('Not saved. The browser refused to store your run.');
  toldRefused = !stored;
}

/** What the driver wants for a new run. */
interface RunChoice extends MapChoice {
  /** The augment that comes along, or null in a first run and in a run without augments. */
  readonly brought: AugmentId | null;
}

/** A new game erases the save. If the boss of that run has fallen, its echoes count first. */
function startNew(choice: RunChoice): void {
  sound.start();
  const saved = loadGame(store);
  if (saved.kind === 'loaded' && bossEchoes(saved.game) > 0) {
    takeSave(store, page);
    watchGame(store, saved.game, page); // The run also proves achievements that nobody has counted yet.
    if (!cashIn(store, saved.game)) { showNotStored(saved.game, () => startNew(choice), showTitle); return; }
  }
  const profile = loadProfile(store);
  const { map, strength, brought } = choice;
  saveProfile(store, { ...profile, lastMap: map, lastStrengths: { ...profile.lastStrengths, [map]: strength }, lastBrought: brought ?? profile.lastBrought });
  begin(newRun(newSeed(), profile, map, strength, hasAugments, brought));
  replaces = true;
  startRadio(game);
  autosave();
}

/** The address also shows bosses that the driver has not met. It gives at least the moves that come before them. */
const winsInPractice = (p: Practice): number => (asked === null || p.map === null ? p.wins : Math.max(p.wins, fallenBefore(p.map, p.strength ?? 0)));

function toPractice(): readonly Met[] {
  const met = metBosses(realStore);
  return asked === null ? met : everyBoss(met);
}

/** Puts another game behind the menu. */
function showBehind(next: Game): void {
  game = next;
  fx.clear();
  scene.snapTo(game);
}

/**
 * Practice on the page of the real game. Until the player leaves, the page has another store and another game, and
 * no achievement can unlock. `back` opens the menu again that the player came from.
 */
function enterPractice(choice: PracticeChoice, back: () => void): void {
  const before = game;
  const notices = banner.empty();
  const entered: Practice = {
    ...choice, wanted: choice.strength, isOwnRig: true, wins: wins(),
    leave: () => {
      practice = null;
      store = realStore;
      banner.putBack(notices);
      showBehind(before);
      back();
    },
  };
  store = practiceStore(realStore);
  watch = null;
  showPractice(entered);
}

function startPractice(p: Practice): void {
  if (p.map === null || p.strength === null) return;
  sound.start();
  const own = p.isOwnRig ? metAs(toPractice(), p.map)?.parts : null;
  // The permanent upgrades are the ones of today, because the next run has them too.
  begin(practiceGame(newSeed(), numberOf(p.map, p.strength), own ?? undefined, loadProfile(realStore).perks));
}

/** Takes the place of the title in practice, with the chosen map behind it. */
function showPractice(p: Practice, last?: LastTry): void {
  let chosen = p;
  const choose = (change: Partial<Practice>): void => {
    practice = chosen = settled(toPractice(), { ...chosen, ...change });
    const { map } = chosen;
    if (map !== null && game.boss.kind !== map) showBehind(createGame(newSeed(), undefined, numberOf(map, 0)));
  };
  phase = 'title';
  hud.show(false);
  radio.clear();
  choose({});
  openMenu(() => practiceView({
    practice: chosen, met: toPractice(), last,
    choose: (change) => {
      choose(change);
      menu.refresh();
    },
    start: () => startPractice(chosen),
    controls: () => openMenu(() => controlsView(() => showPractice(chosen, last))),
    feedback: feedbackButton(isAgain(chosen, last) ? `Practice menu. ${last.result}` : 'Practice menu.', () => showPractice(chosen, last)),
    onClose: asked === null ? p.leave : undefined,
    leaveText: asked === null ? 'Back' : 'Back to the real game',
  }));
}

/** Leads to practice against the boss of a run, once the driver has met it. After a loss, it stands out. */
function practiceButton({ bossNumber, bossKinds }: Win, isLost: boolean, back: () => void): HTMLElement | null {
  const boss = metBosses(store).find(({ kind }) => kind === bossKind(bossNumber, bossKinds));
  if (!boss) return null;
  return h('button', { class: isLost ? 'wide practice' : 'wide', key: 'practice', onClick: () => enterPractice({ map: boss.kind, strength: Math.min(strengthOf(bossNumber, bossKinds), boss.strengths - 1) }, back) },
    h('span', {}, `Practice against the ${BOSS_NAMES[boss.kind]}`, h('small', {}, 'It costs nothing, and nothing in it counts.')));
}

function continueSaved(): void {
  sound.start();
  dropEndedSave(store);
  const result = loadGame(store);
  switch (result.kind) {
    case 'loaded': {
      begin(result.game);
      resumeRadio(game);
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
          h('button', { class: 'wide', key: 'new', onClick: () => chooseMap(startNew) }, 'Start a new game'),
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

/** What the driver has for a new game. The boss of the run that waits can have fallen in an older version, and counts once that run ends. */
function profileForNew(): Profile {
  const saved = loadGame(store);
  return saved.kind === 'loaded' ? withWin(loadProfile(store), saved.game) : loadProfile(store);
}

/** Every new game begins here. Nothing happens to a run that waits before the player has chosen. */
function chooseMap(then: (choice: RunChoice) => void = confirmNew, wanted?: RunChoice): void {
  const profile = profileForNew();
  phase = 'title';
  hud.show(false);
  let selected = wanted?.map ?? nextMap(profile);
  let choices = BOSS_KINDS.filter((map) => isMapOpen(profile, map)).map((map): MapChoice => ({ map, strength: profile.lastStrengths[map] }));
  const choose = (choice: MapChoice): void => {
    selected = choice.map;
    choices = choices.map((old) => (old.map === choice.map ? choice : old));
  };
  if (wanted) choose({ map: wanted.map, strength: wanted.strength });
  const go = (choice: MapChoice): void => chooseAugment(profile, { ...choice, brought: wanted?.map === choice.map ? wanted.brought : null }, then);
  openMenu(() => mapsView(profile, choices, selected, go, (choice) => { choose(choice); menu.refresh(); }, showTitle, hasAugments));
}

/** Comes after the map, because each map lends some. A driver who can bring none goes on at once. */
function chooseAugment(profile: Profile, choice: RunChoice, then: (choice: RunChoice) => void): void {
  if (!canBring(profile)) { then({ ...choice, brought: null }); return; }
  const selected = choice.brought ?? firstToBring(profile, choice.map);
  openMenu(() => bringView(profile, choice.map, selected, (brought) => then({ ...choice, brought }), () => chooseMap(then, choice)));
}

const canBring = (profile: Profile): boolean => hasAugments && bringable(profile).length > 0;

function confirmNew(choice: RunChoice): void {
  if (!hasSave(store)) { startNew(choice); return; }
  const saved = loadGame(store);
  const echoes = saved.kind === 'loaded' ? saved.game.echoes : 0;
  const hasBoss = saved.kind === 'loaded' && bossEchoes(saved.game) > 0;
  openMenu(() => ({
    title: 'Replace your save?', onClose: () => (choice.brought ? chooseAugment(profileForNew(), choice, confirmNew) : chooseMap(confirmNew, choice)),
    body: [
      h('p', {}, 'A run waits for you. There is one save slot, so a new game erases that run for good.'),
      hasBoss ? h('p', {}, `That run has beaten the ${bossName(saved.game.bossNumber, saved.game.bossKinds)}, so you keep its echoes, ${formatInt(keptEchoes(saved.game))} in all.`)
        : echoes > 0 ? h('p', { class: 'bad' }, `You also lose its ${formatEchoes(echoes)}. To keep ${echoes === 1 ? 'it' : 'them'}, continue that run and scuttle the rig from the pause menu.`) : null,
      h('button', { class: 'wide primary', key: 'keep', onClick: showTitle }, 'Keep my save'),
      h('button', { class: 'wide', key: 'replace', onClick: () => startNew(choice) }, `Start over in ${MAPS[choice.map].place}${choice.brought ? ` with ${rulesOf(choice.brought).name}` : ''}`),
      h('button', { class: 'wide', key: 'maps', onClick: () => chooseMap(confirmNew, choice) }, 'Back to the maps'),
    ],
  }));
}

/** How often a thumb has to push for a slam toward the ceiling. */
const TWICE = 'twice while you fall up, and let go in between. In the chamber of a boss, once is enough';

function controlsView(onClose: () => void): MenuView {
  const row = (key: string, text: string): HTMLElement[] => [h('dt', {}, key), h('dd', {}, text)];
  const can = (move: MoveId): boolean => (phase !== 'title' && game.augments ? canMove(game, move) : hasMove(wins(), move));
  const [canSlam, canFlip] = [can('slam'), can('flip')];
  const slam = (how: string, up: string): HTMLElement[] => canSlam ? row('In the air', `${how} for Dead weight${canFlip ? `, ${up}` : ''}. After a fall of 3 tiles, you break the ground. After 12, you smash rock one kind too hard for your drill, but that costs about 8 hull. Anything inside is lost`) : [];
  const pitch = can('pitch') ? row('No key', 'Perfect pitch works by itself. Below ground, a pointer shows for 3 seconds, at most every 20. It turns to a relic within 15 tiles, or to an echo or a lot of ore while you see nothing good nearby. In a fight, it turns red and points to where the next hit comes from') : [];
  const flip = (key: string, how: string): HTMLElement[] => canFlip ? row(key, `Wrong way up. Below ground, you fall up for ${FLIP.seconds} seconds, and so does everything loose. ${how}. It burns twice the fuel of flying. Press again to stop early. After that, it needs ${FLIP.wait} seconds`) : [];
  const fly = canFlip ? 'Fly. You only dig upward with Wrong way up' : 'Fly. You cannot dig upward';
  const cut = (key: string, more: string): HTMLElement[] => can('cut') ? row(key, `Short cut. Below ground, you shoot 4 tiles in the direction you hold or face, through ground or air. After that, it needs 8 seconds. ${more}`) : [];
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
          ...flip('Second round button', joypadIsAway() ? 'To drill into the ceiling, press right above the rig and hold' : 'Push the joypad up to drill into the ceiling'),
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
        ...pitch),
      h('p', { class: 'dim' }, `${usesTouch() ? '' : 'W, A, S and D also work. '}You can only dig while standing on the ground${canFlip ? ', or on the ceiling while you are upside down' : ''}.`),
      h('button', { class: 'wide primary', key: 'ok', onClick: onClose }, 'Back'),
    ],
  };
}

/** Opens the board over a menu. Closing it goes back to that menu. */
const boardButton = (back: () => void): HTMLElement =>
  achievementsButton(store, () => openMenu(() => achievementsView(store, back)));

const TEST_TEXT = 'This is a test. Your own game is untouched.';

const transferButton = (onClick: () => void): HTMLElement => h('button', { class: 'wide', key: 'move', onClick }, 'Transfer progress');

/** `place` tells the people who read the report where the player was. */
const feedbackButton = (place: string, back: () => void, isEnd = false): HTMLElement =>
  h('button', {
    class: 'wide', key: 'feedback',
    onClick: () => void showFeedback(transfer, { place, practice, back, isEnd, ended: lastEnded }),
  }, 'Send feedback');

function showTitle(): void {
  if (practice !== null) { showPractice(practice); return; }
  phase = 'title';
  hud.show(false);
  radio.clear();
  dropEndedSave(store);
  const saved = loadGame(store);
  if (saved.kind === 'loaded' && saved.game.boss.kind !== game.boss.kind) showBehind(titleGame(saved.game.boss.kind));
  const hasRun = saved.kind !== 'none';
  const profile = loadProfile(store);
  openMenu(() => ({
    title: 'Gravelheart', className: 'title',
    body: [
      isTest ? h('p', { class: 'note' }, `${noteOf(store)} ${TEST_TEXT}`) : h('p', {}, 'The moon hums at night. Your job is to dig.'),
      hasRun ? h('button', { class: 'wide primary', key: 'continue', onClick: continueSaved }, 'Continue') : null,
      h('button', { class: hasRun ? 'wide' : 'wide primary', key: 'new', onClick: () => chooseMap() }, 'New game'),
      // Early, because a phone held sideways does not show the last buttons.
      isTest ? h('button', { class: 'wide', key: 'leave', onClick: () => openPage(false) }, 'Back to your own game') : null,
      profile.echoes > 0 || profile.runsEnded > 0
        ? h('button', { class: 'wide', key: 'perks', onClick: showPerks }, 'Permanent upgrades')
        : null,
      metBosses(store).length === 0 ? null : h('button', { class: 'wide', key: 'practice', onClick: () => enterPractice({ map: null, strength: null }, showTitle) }, 'Practice'),
      boardButton(showTitle),
      h('button', { class: 'wide', key: 'controls', onClick: () => openMenu(() => controlsView(showTitle)) }, 'Controls'),
      transferButton(() => void showExport(transfer, { isTest, back: showTitle }, true)),
      feedbackButton('Title.', showTitle),
    ],
  }));
}

/** For a link that comes while the page has a run that is not stored. That run stays until the save takes its place. */
function confirmLink(linked: string): void {
  const isGoingOn = phase === 'playing';
  const keep = isGoingOn ? showPause : afterEnd;
  if (!isGoingOn) endTimer = 0; // Or the end of the run would come over this menu.
  openMenu(() => ({
    title: 'Your run is not stored', onClose: keep,
    body: [
      h('p', { class: 'bad' }, `The browser refused to store your run. If you open the save from this link, you lose everything since your run was last stored.${isGoingOn ? ' You can still copy it with Transfer progress in the pause menu.' : ''}`),
      h('button', { class: 'wide primary', key: 'keep', onClick: keep }, 'Keep my run'),
      h('button', { class: 'wide', key: 'look', onClick: () => void openSave(transfer, linked, keep) }, 'See what is in the save'),
    ],
  }));
}

/**
 * What a new page opens with. A save in the address comes first, and then the end of a won run if the last page
 * closed before the driver had seen it.
 */
function showStart(): void {
  showTitle();
  const linked = takeLinkedSave();
  if (linked !== null) { void openSave(transfer, linked, showStart); return; }
  const win = practice === null ? loadWin(store) : null;
  if (!win) return;
  openMenu(() => ({
    title: `You beat the ${bossTitle(win.bossNumber, win.bossKinds)}`,
    body: [
      h('p', {}, `You have not seen the end of that run yet. Its ${formatEchoes(win.echoes + win.bossPay)} are stored.`),
      h('button', { class: 'wide primary', key: 'story', onClick: () => showStory(win) }, 'See how it ended'),
      h('button', { class: 'wide', key: 'summary', onClick: () => showWin(win) }, 'Go to the summary'),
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

const JOYPAD_HINT = 'Tap the small joypad to get it back';

/** Brings the joypad back, or lets it step back for a player who steers by touching the game. */
function useJoypad(on: boolean): void {
  stick.release();
  steer.forgetHabit();
  if (!on) steer.joypadLeft();
  const isFirst = setJoypadAway(store, !on);
  if (isFirst && !on) toast.hint(JOYPAD_HINT, STILL_REACHES, { isUrgent: true });
  if (on) toast.dropHint(JOYPAD_HINT);
}

/** What the player can change in the middle of a run. */
function settings(): readonly (HTMLElement | null)[] {
  return [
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
  ];
}

function showPause(): void {
  if (practice !== null) { showPracticePause(practice); return; }
  if (isTaken()) { showTaken(); return; }
  const saved = save();
  const news = newsInFight(game);
  const goOn = (): void => {
    if (news) heardRadio(game, news);
    closeMenu();
  };
  openMenu(() => ({
    title: 'Paused', onClose: goOn,
    body: [
      news && h('p', {}, h('strong', {}, news.from), ' ', news.text),
      h('p', { class: saved ? 'dim' : 'bad' }, saved
        ? isTest ? `Saved just now. ${TEST_TEXT}` : 'Saved just now. You can close the page and go on from here later.'
        : 'Not saved. The browser refused to store your run. Check that this site may keep data.'),
      // Only a run from when a win did not end it can be here with a fallen boss.
      bossEchoes(game) > 0 ? h('p', { class: 'good' }, `You have beaten the ${bossName(game.bossNumber, game.bossKinds)}. When this run ends, in any way, you get ${formatEchoes(bossEchoes(game))} for it.`) : null,
      h('button', { class: 'wide primary', key: 'resume', onClick: goOn }, 'Resume'),
      // A phone held sideways shows only about three buttons without scrolling, so this one comes early.
      h('button', { class: 'wide', key: 'title', onClick: showTitle }, h('span', {}, saved ? 'Save and quit' : 'Quit without saving'),
        saved ? h('span', { class: 'dim' }, 'Your run waits for you') : null),
      boardButton(showPause),
      ...settings(),
      transferButton(() => {
        if (isTaken()) showTaken(); // Another tab has the run, or has ended it, since this menu opened.
        else void showExport(transfer, { isTest, back: showPause });
      }),
      feedbackButton('Pause menu.', showPause),
      h('button', { class: 'wide', key: 'scuttle', onClick: confirmScuttle }, h('span', {}, 'Scuttle the rig'),
        h('span', { class: 'dim' }, keptEchoes(game) > 0 ? `Ends the run, keeps ${formatEchoes(keptEchoes(game))}` : 'Ends the run')),
      ...gearGoals(),
    ],
  }));
}

function showPracticePause(p: Practice): void {
  openMenu(() => ({
    title: 'Paused', onClose: closeMenu,
    body: [
      h('p', { class: 'dim' }, 'This is practice. Nothing counts, and nothing is saved.'),
      h('button', { class: 'wide primary', key: 'resume', onClick: closeMenu }, 'Resume'),
      h('button', { class: 'wide', key: 'again', onClick: () => startPractice(p) }, 'Start over'),
      h('button', { class: 'wide', key: 'title', onClick: showTitle }, 'Stop'),
      ...settings(),
      feedbackButton('Pause menu.', () => showPracticePause(p)),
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

/**
 * The run ends at the moment the boss falls or the rig is lost, not when the menu about it opens. So nothing
 * is lost if the page closes before that.
 */
function endRun(next: 'won' | 'wrecked', delay: number, then: () => void): void {
  phase = next;
  steer.release(); // The marks would stay on the screen until the menu opens.
  endTimer = delay;
  const taken = isTaken();
  afterEnd = taken ? showTaken : then;
  if (!taken) settle();
}

/** Puts the echoes of the run into the profile, unless they are there already. That erases the run, so a report gets it first. */
function settle(): boolean {
  const save = practice === null ? lastStored(store, game) : null;
  const kept = cashIn(store, game);
  if (save) lastEnded = { save, profile: store.getItem(PROFILE_KEY) };
  return kept;
}

/** The run is still in its save then, because nothing gets erased before the profile has its echoes. */
function showNotStored(ended: Game, retry: () => void, onClose?: () => void): void {
  openMenu(() => ({
    title: 'Echoes not stored', onClose,
    body: [
      h('p', {}, `The browser refused to store the end of this run and its ${formatEchoes(keptEchoes(ended))}, so nothing was erased. Check that this site may keep data, then try again.`),
      h('button', { class: 'wide primary', key: 'retry', onClick: retry }, 'Try again'),
    ],
  }));
}

/** What a run was, for the menu at its end. */
function runStats(run: Win, found: string, forBoss: number): HTMLElement {
  return h('dl', { class: 'stats' },
    h('dt', {}, 'Deepest point'), h('dd', {}, `${formatInt(run.deepestRow * 5)} m`),
    h('dt', {}, 'Time played'), h('dd', {}, formatTime(run.playTime)),
    h('dt', {}, found), h('dd', {}, formatInt(run.echoes)),
    forBoss > 0 ? h('dt', {}, `Echoes for the ${bossTitle(run.bossNumber, run.bossKinds)}`) : null,
    forBoss > 0 ? h('dd', {}, formatInt(forBoss)) : null);
}

/** `seen` are the achievements of the run, for a driver who comes back to this menu. */
function showWreck(cause: WreckCause, seen?: readonly Notice[]): void {
  // This does nothing if the echoes went to the profile when the rig was lost.
  if (!settle()) { showNotStored(game, () => showWreck(cause)); return; }
  const canSpend = loadProfile(store).echoes > 0;
  const unseen = seen ?? banner.empty();
  openMenu(() => ({
    title: 'Rig lost',
    body: [
      h('p', {}, `${WRECK_TEXT[cause]}${shieldText(game, cause)} This run is over. The cash, the equipment, and the cargo are gone. Your echoes stay.`),
      runStats(game, 'Echoes kept', bossEchoes(game)),
      canSpend ? h('button', { class: 'wide primary', key: 'perks', onClick: showPerks }, 'Permanent upgrades') : null,
      game.boss.mode === 'fighting' ? practiceButton(game, true, () => showWreck(cause, unseen)) : null,
      h('button', { class: canSpend ? 'wide' : 'wide primary', key: 'new', onClick: () => chooseMap() }, 'Start a new run'),
      h('button', { class: 'wide', key: 'title', onClick: showTitle }, 'Back to the title'),
      feedbackButton(`Rig lost. ${WRECK_TEXT[cause]}`, () => showWreck(cause, unseen), true),
      // Last, because a small phone would scroll past the reason to get to the main button otherwise.
      noticesView(unseen),
    ],
  }));
}

/** The augments that this win opened. A boss that had fallen before opens none. */
function augmentsFrom({ bossNumber, bossKinds, beatenBefore }: Win): readonly HTMLElement[] {
  if (isReturn(bossNumber, bossKinds, beatenBefore)) return [];
  return openedByWin(bossKind(bossNumber, bossKinds)).map((id) => h('p', {}, h('strong', {}, `You opened ${rulesOf(id).name}. `),
    `${rulesOf(id).blurb} Bring it along to a new run, or choose it in the Works once your ${partName(id)} has tier 3.`));
}

/** What this win opened: the next map, and the next strength of this boss. */
function whatOpened(win: Win): (Node | null)[] {
  const profile = loadProfile(store);
  const kind = bossKind(win.bossNumber, win.bossKinds);
  const map = isReturn(win.bossNumber, win.bossKinds, win.beatenBefore) ? undefined : BOSS_KINDS[BOSS_KINDS.indexOf(kind) + 1];
  return [
    map ? h('h3', {}, `You opened ${MAPS[map].place}`) : null,
    map ? h('div', { class: 'map opened' }, openCard(profile, { map, strength: 0 }, false, () => chooseMap(), hasAugments)) : null,
    win.opened ? h('p', {}, `You can now choose the ${BOSS_NAMES[kind]} at strength ${win.opened}. A win over it pays ${formatEchoes(bossPay(kind, win.opened - 1))}.`) : null,
  ];
}

/**
 * The end of a run that was won. There is no way back into it. A win that is not the game on this page is from
 * an earlier page, and its echoes are stored already. This is the last the driver sees of it, so it does not come again.
 */
function showWin(ended: Win, seen?: readonly Notice[]): void {
  if (ended === game && !settle()) { showNotStored(game, () => showWin(ended)); return; }
  // Only the stored win knows what it opened.
  const stored = loadWin(store);
  const win = stored?.seed === ended.seed ? stored : ended;
  forgetWin(store, win);
  const unseen = seen ?? banner.empty();
  openMenu(() => ({
    title: `You beat the ${bossTitle(win.bossNumber, win.bossKinds)}`, startsAtTop: true,
    body: [
      h('p', {}, 'This run is over, and you won it. The cash, the equipment, and the cargo stay behind. Your echoes come with you.'),
      runStats(win, 'Echoes found', win.bossPay),
      ...(hasAugments ? augmentsFrom(win) : movesFrom(win.bossNumber, win.bossKinds, win.beatenBefore).map(({ name, does }) => h('p', {}, h('strong', {}, `You got ${name} for every run. `), does))),
      bringsFinish(win.bossNumber, win.bossKinds, win.beatenBefore) ? h('p', {}, h('strong', {}, `You got the ${STONE_FINISH.name.toLowerCase()}. `), STONE_FINISH.does) : null,
      ...whatOpened(win),
      h('button', { class: 'wide primary', key: 'perks', onClick: showPerks }, 'Permanent upgrades'),
      h('button', { class: 'wide', key: 'new', onClick: () => chooseMap() }, 'Start a new run'),
      practiceButton(win, false, () => showWin(win, unseen)),
      h('button', { class: 'wide', key: 'title', onClick: showTitle }, 'Back to the title'),
      feedbackButton(`Won against the ${bossName(win.bossNumber, win.bossKinds)}.`, () => showWin(win, unseen), true),
      noticesView(unseen),
    ],
  }));
}

function confirmScuttle(): void {
  const echoes = keptEchoes(game);
  openMenu(() => ({
    title: 'Scuttle the rig?', onClose: showPause,
    body: [
      h('p', {}, `This blows up the rig and ends the run for good, with the cash and everything you built. You keep ${echoes > 0 ? formatEchoes(echoes) : 'no echoes, because you have found none'}. You cannot undo this.`),
      h('button', { class: 'wide primary', key: 'keep', onClick: closeMenu }, 'Keep driving'),
      // The events are drained at once, so the run is over even if the page closes before the next frame.
      h('button', { class: 'wide', key: 'scuttle', onClick: () => { closeMenu(); wreck(game, 'scuttle'); drainEvents(); } }, 'Scuttle the rig'),
    ],
  }));
}

function showPerks(): void {
  phase = 'title';
  hud.show(false);
  openMenu(() => perksView({ store, sound, refresh: () => menu.refresh(), start: () => chooseMap(), close: showTitle, hasAugments }));
}

function showStory(win: Win, page = 0): void {
  const story = bossStory(win.bossNumber, win.bossKinds, win.beatenBefore);
  const last = page >= story.length - 1;
  // Only the run on this page can go on, if it is from before a win ended it.
  const goesOn = win === game && game.status.kind === 'active';
  openMenu(() => ({
    title: last ? 'The claim is empty' : STORY_TITLES[bossKind(win.bossNumber, win.bossKinds)],
    body: [
      h('p', {}, story[page] ?? ''),
      last && goesOn ? h('p', { class: 'dim' }, `A win ends the run now, but yours began before that. You can keep digging. When it ends, you get ${formatEchoes(bossEchoes(game))} for the ${bossName(game.bossNumber, game.bossKinds)}.`) : null,
      h('button', { class: 'wide primary', key: `next${page}`, onClick: !last ? () => showStory(win, page + 1) : goesOn ? goHome : () => showWin(win) }, last && goesOn ? 'Head home' : 'Next'),
    ],
  }));
}

/** For a run that goes on after the win. The rig goes back to town and the game saves, so the way up cannot end the run. */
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
        h('span', {}, `Outpost at ${formatMeters(outpostMeters(o))}`), h('span', { class: 'dim' }, `${layerAt(game.boss.kind, o.row).name}, ${outpostSide(o)}`))),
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

/** Enters or travels. Returns whether there is something for it here. */
function dock(): boolean {
  const gate = gateAt(game);
  if (gate) { useGate(gate); return true; }
  const building = nearBuilding(game);
  if (!building) return false;
  sound.click();
  if (isTaken()) { showTaken(); return true; }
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
  return true;
}

/** For menus that change the run, such as a shop. */
function refreshAndSave(): void {
  menu.refresh();
  save();
}

function onCommand(command: Command): void {
  sound.start();
  // The run is over, so there is nothing to pause and nothing to use.
  if (phase === 'won' && command.kind !== 'mute' && command.kind !== 'zoom') {
    if (command.kind === 'pause') endTimer = Math.min(endTimer, 1e-6);
    return;
  }
  switch (command.kind) {
    case 'dock': dock(); return;
    case 'use': if (!dock()) askCut(game); return;
    case 'cut': askCut(game); return;
    case 'flip': askFlip(game); return;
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

/** It is no longer true. */
function dropTurnHint(): void {
  if (turnedHint && toast.dropHint(turnedHint.text)) turnHintWasSeen(store, turnedHint);
  turnedHint = null;
}

/** Says at the first turns what is new, for example which way the drill goes, for as long as that is so. */
function tellOfTurn(isUpsideDown: boolean): void {
  dropTurnHint();
  const hint = turnHint(store, isUpsideDown, isOverGlass(game));
  turnedHint = hint;
  if (hint) toast.hint(hint.text, HINT_SECONDS, { onRead: () => turnHintWasRead(store, hint) });
}

type Landed = Extract<GameEvent, { kind: 'landed' }>;

/** How to land softly the next time. */
function landingAdvice(landing: Landed | null): string {
  // The rig hit what it flew away from, so neither the ground nor the ceiling is where the driver has to brake.
  if (landing?.onHead) return 'Hard landing on the head. Slow down before gravity turns over.';
  return landing && landing.pull < 0 ? 'Hard landing. Fly away from the ceiling to brake.' : 'Hard landing. Fly up to brake before you touch the ground.';
}

/** Shows and plays what happened. Returns whether any of it has to be saved at once. */
function drainEvents(): boolean {
  const tried = practice;
  // First, because a lost rig ends the run below, and an ended run unlocks nothing more.
  if (watch) banner.add(checkAchievements(store, game, watch));
  const changed = game.events.some((event) => SAVED_EVENTS.has(event.kind));
  let landing: Landed | null = null;
  for (const event of game.events) {
    fx.onEvent(event);
    fx.onRigEvent(game, event);
    sound.onEvent(event, game);
    switch (event.kind) {
      // The boss shows its next sign, so what was said about the last one is wrong by now.
      case 'bossWindup': radio.drop('bossSign'); break;
      case 'radio': radio.push(event.message); break;
      case 'turned': tellOfTurn(event.pull < 0); break;
      case 'landed': landing = event; break;
      case 'itemRefused': toast.show(event.reason); break;
      case 'digRefused':
        if (refusedAgo > NEW_TRY) toast.show('Not enough fuel to dig. Fill up first.');
        refusedAgo = 0;
        break;
      // A slam that smashes a shelf hurts on purpose, and one that breaks nothing has just said why.
      case 'hurt': if (event.cause === 'fall' && !game.events.some(({ kind }) => kind === 'slam' || kind === 'hitWasted')) toast.show(landingAdvice(landing)); break;
      case 'bossFell':
        if (tried === null) endRun('won', STORY_DELAY, () => showStory(game));
        else endRun('won', PRACTICE_DELAY, () => showPractice(tried, { ...tried, result: `You beat the ${bossName(game.bossNumber, game.bossKinds)} in ${Math.round(game.playTime)} seconds.` }));
        break;
      case 'wrecked': endRun('wrecked', WRECK_DELAY, () => (tried === null ? showWreck(event.cause) : showPractice(tried, { ...tried, result: `${WRECK_TEXT[event.cause]}${shieldText(game, event.cause)}` }))); break;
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
  const running = isPlaying();

  if (running) {
    const { rig: { action, grounded, press, slamming, vy }, flip: { pull } } = game;
    const { controls: steered, isOn, isNext } = steer.update(scene.rigOnScreen(game), { isDigging: action.kind !== 'free', isStanding: grounded, isOnBoss: canDrillBoss(game), canSlam: press !== 'new' && canMove(game, 'slam'), fallSpeed: grounded ? 0 : Math.max(0, vy * pull), pull, isOverGlass: isOverGlass(game), isSlamming: slamming || press === 'new' }, dt);
    // One step of the rules sees the gap before the next press, however many of them this frame has.
    if (isNext) input.pointer.set({ isOn: false, asks: () => NO_INPUT });
    // If gravity turns within this frame, the finger waits for the next one.
    input.pointer.set({ isOn, asks: (now) => (now === pull ? steered : NO_INPUT) });
    owed += dt;
    while (owed >= STEP && game.status.kind !== 'wrecked') {
      step(game, input.controls(game), STEP);
      owed -= STEP;
    }
    if (game.status.kind === 'wrecked') owed = 0;
    if (game.flip.pull < 0 && game.flip.left <= FLIP.warn) dropTurnHint(); // From here on, Up only brakes.
    const wasInFight = isInFight;
    isInFight = game.boss.mode === 'fighting' && isInArena(game);
    // Again after a trip to the shops, because the rig can be a better one then.
    if (practice === null && isInFight && !wasInFight) noteMeeting(store, game);
    if (isInFight && !wasInFight) radio.drop('shield');
    if (game.tremorLeft > 0) fx.addShake(dt * 0.9);
    saveIn -= dt;
    refusedAgo += dt;
    if ((drainEvents() || saveIn <= 0) && game.status.kind === 'active') autosave();
    if (phase === 'playing') warnAboutFuel(dt);
    fx.emitRigTrail(game, dt);
    fx.emitRumble(game, dt);
    radio.update(dt);
  }
  if ((running || phase === 'wrecked') && endTimer > 0) {
    endTimer -= dt;
    if (endTimer <= 0) {
      if (game.status.kind !== 'active') radio.clear(); // The last message would stick out from behind the menus.
      afterEnd();
    }
  }
  if (!menu.isOpen) fx.step(dt, game.flip.pull);
  if (phase !== 'playing') toast.dropHint(); // It is about a run that is over, or that waits behind the title.
  toast.update(dt, menu.isOpen, radio.isOn);

  const near = running ? nearBuilding(game) : null;
  scene.draw(game, fx, now / 1000, dt, near?.id ?? null, phase !== 'playing' && phase !== 'won');
  const gate = running ? gateAt(game) : null;
  const entry = gate ? gateEntry(gate) : near && buildingEntry(near);
  hud.update(game, entry, dt);
  corner.offer(entry);
  // Comes after everything that it makes room for.
  banner.update(dt, !menu.isOpen);
  sound.update(running ? game : null, running && phase === 'playing' && game.rig.fuel / maxFuel(game) < LOW_FRACTION);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  scene.resize();
  if (way !== screenWay()) steer.release(); // The rig is somewhere else on the screen now, but the finger is not.
  way = screenWay();
  scene.zoom = zooms[way];
  // The menus tell how much the screen shows. The keyboard of a phone changes the size too, and a redraw would close it.
  if (!isField(document.activeElement)) menu.refresh();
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
// A link that opens in a tab with the game changes the end of its address and nothing else.
window.addEventListener('hashchange', () => {
  if (!hasLinkedSave()) return;
  // A run that has ended is in the profile, and one that another tab has taken is stored by that one.
  if (phase === 'title' || (phase === 'playing' && save()) || isTaken()) showStart();
  else confirmLink(takeLinkedSave() ?? '');
});
// Phones allow sound only once a finger lifts, and can stop it while the game is in the background.
window.addEventListener('pointerup', () => sound.start());

scene.snapTo(game);
showStart();
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  // Lets the browser console inspect and change the running game during development.
  Object.assign(window, { dev: { get game() { return game; }, begin, showStory: () => showStory(game), showStart, rigOnScreen: () => scene.rigOnScreen(game) } });
}
