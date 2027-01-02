import { RIG, WORLD } from '../config';
import type { BossKind } from '../data/bosses';
import type { BuildingId } from '../data/buildings';
import { cutWait } from '../sim/augments/cut';
import { canMove } from '../sim/augments/level';
import { canSmash, slamRows } from '../sim/augments/slam';
import { CEILING, FLOOR } from '../sim/arena';
import { bossHealth, drillsBoss, isOverGlass } from '../sim/boss';
import { pullOn, turnLeft } from '../sim/flip';
import { isChamberLit, lampColumns, lightOf, sightAt } from '../sim/sight';
import { fallen, needsAgain } from '../sim/slam';
import type { Game } from '../sim/state';
import { CELL } from '../sim/tiles';
import { getCell } from '../sim/world';
import { roomEdges } from '../ui/room';
import { coveredByControls, panelsOnScreen } from '../ui/touch';
import { approach, clamp, hash2, lerp, smoothstep } from '../util';
import { drawInWorld, drawOnRig, drawOverDark, poseRig } from './augments';
import type { Ctx } from './canvas';
import { disc } from './canvas';
import { Fog } from './fog';
import type { Effects } from './fx';
import { buildGroundSprites, paintGroundSprites, paintLayers, withMap, type GroundSprites } from './ground';
import { drawJobSites } from './jobArt';
import { drawOutposts } from './outpostArt';
import type { Area, Places } from './pointerPlaces';
import { drawPointers } from './pointers';
import { drawChoir, drawChoirAttacks } from './choirArt';
import { drawHeart, drawKeeper, drawKeeperAttacks } from './keeperArt';
import { drawListener, drawListenerLip, drawListenerSigns } from './listenerArt';
import { drawBallast, drawFaintArrow, drawRig, drawTurnClock } from './rigArt';
import { lampTile, lowestMiddle, roomMiddle, roomTile, textScale, tileSize, townLift, zoomRange } from './view';
import { drawUnderstudyFight } from './understudyArt';
import { drawVise, drawViseMarks, drawViseSigns } from './viseArt';
import { LOOKS } from './looks';
import { Terrain } from './terrain';
import { drawTown } from './town';

/** Sprites are painted at most this large. A tile that is larger shows them stretched. */
const MAX_SPRITE = 200;
/** Seconds the zoom has to rest before new sprites get painted, and how many milliseconds of each frame that takes. */
const REST = 0.2;
const PAINT_TIME = 4;
/** Seconds in which the rig rolls over when gravity turns, and how flat it gets on the way. */
const ROLL_TIME = 0.24;
/** Where the drill points during a charge. */
const CHARGES = { [-1]: 'left', 0: 'down', 1: 'right' } as const;
const FLATTEST = 0.2;

/** The ground is packed around the Listener, the Vise has bitten the crystal off, and the Understudy is made of it. */
const HAS_CRYSTAL = { keeper: true, choir: true, listener: false, vise: false, understudy: false } as const satisfies Record<BossKind, boolean>;

export interface HiddenLight {
  readonly lit: number;
  readonly shown: number;
}

function drawBoss(ctx: Ctx, g: Game, time: number): void {
  const { boss } = g;
  switch (boss.kind) {
    case 'keeper': drawKeeper(ctx, boss, time); return;
    case 'choir': drawChoir(ctx, boss, bossHealth(g), time); return;
    case 'listener': drawListener(ctx, boss, time); return;
    case 'vise': drawVise(ctx, g, boss, time); return;
    case 'understudy': return; // It goes over the darkness, with all of its signs.
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}

function drawBossAttacks(ctx: Ctx, g: Game, time: number): void {
  const { boss } = g;
  switch (boss.kind) {
    case 'keeper': drawKeeperAttacks(ctx, boss, time); return;
    case 'choir': drawChoirAttacks(ctx, boss, time); return;
    case 'listener': drawListenerLip(ctx, boss); return;
    case 'vise':
    case 'understudy': return;
    default: {
      const _exhaustive: never = boss;
      return _exhaustive;
    }
  }
}

export class Scene {
  private readonly ctx: Ctx;
  private readonly fog = new Fog();
  private readonly terrain = new Terrain();
  /** Where the arrows and their labels are. */
  private readonly arrowPlaces: Places = new Map();
  /** Can be of another size than the tile, until the zoom rests and new ones are painted. */
  private sprites: GroundSprites;
  private painting: ReturnType<typeof paintGroundSprites> | null = null;
  /** The sprites that have all of their layers. */
  private complete: GroundSprites | null = null;
  /** Canvas pixels per CSS pixel. */
  private ratio = 1;
  /** The tile size that shows as much as this screen does without a zoom. */
  private standard = 0;
  /** The tile size on its way to the player's zoom. */
  private gliding: number;
  private tile: number;
  private rested = 0;
  private camX: number = WORLD.spawnX;
  private camY = -2;
  private tilt = 0;
  /** How the rig looks. The driver can change it between two runs. */
  finish: 'paint' | 'stone' = 'paint';
  /** 0 with the wheels down, and 1 with the wheels up. */
  private rolled = 0;

  /** `zoom` is 1 for the standard view, and more when the camera is closer. */
  constructor(private readonly canvas: HTMLCanvasElement, public zoom = 1) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot draw to a 2D canvas');
    this.ctx = ctx;
    this.resize();
    this.gliding = this.standard;
    this.tile = this.standard;
    this.sprites = buildGroundSprites(this.standard);
  }

  /** Matches the canvas to the window. */
  resize(): void {
    this.ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, Math.round(window.innerWidth * this.ratio));
    const h = Math.max(240, Math.round(window.innerHeight * this.ratio));
    this.canvas.width = w;
    this.canvas.height = h;
    const before = this.standard;
    this.standard = tileSize(w, h);
    if (before > 0) this.gliding *= this.standard / before;
  }

  private range(g: Game): { readonly min: number; readonly max: number } {
    return zoomRange(this.canvas.width, this.canvas.height, this.ratio, lampColumns(g));
  }

  private lampTile(g: Game): number {
    return lampTile(this.canvas.width, this.canvas.height, this.ratio, lampColumns(g));
  }

  /** The tile size the player asks for, as far as this screen and the lamp allow it. */
  private asked(g: Game): number {
    const { min, max } = this.range(g);
    return clamp(this.standard * this.zoom, min, max);
  }

  /** The Understudy is always on the other side of the chamber, so the screen has to show both sides while it fights. */
  private wanted(g: Game): number {
    return isOverGlass(g) ? Math.min(this.asked(g), roomTile(this.canvas.height, roomEdges(), this.ratio, WORLD.chamberRows)) : this.asked(g);
  }

  /** Brings the camera closer by a factor, or further away when it is below 1. */
  zoomBy(factor: number, g: Game): void {
    const { min, max } = this.range(g);
    this.zoom = clamp(this.asked(g) * factor, min, max) / this.standard;
  }

  /** The zoom on the screen. The one the player asked for can be out of range, for example with a weaker lamp. */
  zoomInUse(g: Game): number { return this.asked(g) / this.standard; }

  /** How many columns the lamp lights and how many the screen shows, or null if it shows them all. */
  hiddenLight(g: Game): HiddenLight | null {
    const tile = Math.round(this.wanted(g));
    if (tile <= this.lampTile(g)) return null;
    return { lit: Math.min(lampColumns(g), WORLD.width), shown: Math.floor(this.canvas.width / tile) };
  }

  /** Moves the camera just far enough away to show all columns the lamp lights. */
  showAllLight(g: Game): void {
    this.zoom = this.lampTile(g) / this.standard;
  }

  /** Moves the tile size toward the player's zoom, and paints new sprites once it rests there, or the ones that a new map still needs. */
  private glide(g: Game, dt: number): void {
    const goal = this.wanted(g);
    this.gliding = Math.abs(goal - this.gliding) < 0.5 ? goal : lerp(this.gliding, goal, 1 - Math.exp(-dt * 14));
    const tile = Math.round(this.gliding);
    this.rested = tile === this.tile ? this.rested + dt : 0;
    this.tile = tile;
    const size = Math.min(tile, MAX_SPRITE);
    if (this.rested < REST || (this.sprites.tile === size && this.sprites === this.complete)) { this.painting = null; return; }
    this.painting ??= this.sprites.tile === size ? paintLayers(this.sprites) : paintGroundSprites(size, this.sprites.map);
    const start = performance.now();
    do {
      const step = this.painting.next();
      if (!step.done) continue;
      this.sprites = step.value;
      this.complete = step.value;
      this.painting = null;
      return;
    } while (performance.now() - start < PAINT_TIME);
  }

  /** Puts the camera on the rig at once, for a new game and after a trip. */
  snapTo(g: Game): void {
    this.gliding = this.wanted(g);
    this.tile = Math.round(this.gliding);
    this.rolled = g.flip.pull < 0 ? 1 : 0;
    this.fog.clear();
    this.arrowPlaces.clear();
    const [x, y] = this.target(g);
    this.camX = x;
    this.camY = y;
  }

  /** Where the top left corner of the screen is in the world, and the size of a tile, all in canvas pixels. */
  corner(shakeX = 0, shakeY = 0): { readonly left: number; readonly top: number; readonly tile: number } {
    const { tile, canvas } = this;
    return {
      left: Math.round((this.camX + shakeX) * tile - canvas.width / 2),
      top: Math.round((this.camY + shakeY) * tile - canvas.height / 2),
      tile,
    };
  }

  /** Where the rig is on the screen, and the size of a tile, in CSS pixels. */
  rigOnScreen({ rig }: Game): { readonly x: number; readonly y: number; readonly tile: number } {
    const { left, top, tile } = this.corner();
    return { x: (rig.x * tile - left) / this.ratio, y: (rig.y * tile - top) / this.ratio, tile: tile / this.ratio };
  }

  /** What covers arrows: the panels, and everything outside the screen. */
  private coversOfArrows(g: Game): Area[] {
    const { innerWidth, innerHeight } = window;
    const { x, y, tile } = this.rigOnScreen(g);
    const unit = tile * textScale(this.tile, this.ratio);
    const all = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };
    return [{ ...all, right: 0 }, { ...all, left: innerWidth }, { ...all, bottom: 0 }, { ...all, top: innerHeight }, ...panelsOnScreen()]
      .map(({ left, right, top, bottom }) => ({ left: (left - x) / unit, right: (right - x) / unit, top: (top - y) / unit, bottom: (bottom - y) / unit }));
  }

  /** Every panel and button over the game, in tiles of the world. */
  private panelsInWorld({ left, top, tile }: ReturnType<Scene['corner']>): Area[] {
    const [toX, toY] = [(x: number): number => (x * this.ratio + left) / tile, (y: number): number => (y * this.ratio + top) / tile];
    return panelsOnScreen().map((panel) => ({ left: toX(panel.left), right: toX(panel.right), top: toY(panel.top), bottom: toY(panel.bottom) }));
  }

  private target(g: Game): [number, number] {
    const halfW = this.canvas.width / this.tile / 2;
    const halfH = this.canvas.height / this.tile / 2;
    const { rig } = g;
    // Show more sky when the rig is in town.
    const rows = halfH * 2;
    const room = isOverGlass(g) ? roomEdges() : null;
    const { sides, bottom, clearRows } = { ...coveredByControls(), ...room };
    const coveredRows = (bottom / window.innerHeight) * rows;
    const coveredColumns = (sides / window.innerWidth) * halfW * 2;
    const lift = lerp(-townLift(rows, coveredRows, clearRows), 0, smoothstep(0, 7, rig.y));
    // Shows some rock beyond the edges of the world, so the rig never stands behind the controls.
    const first = halfW - coveredColumns;
    const last = WORLD.width - halfW + coveredColumns;
    const x = first > last ? WORLD.width / 2 : clamp(rig.x, first, last);
    const y = room
      ? roomMiddle((CEILING + FLOOR) / 2, room, this.ratio, this.tile)
      : clamp(rig.y + lift, -WORLD.skyCeiling, lowestMiddle(WORLD.soilRows + WORLD.chamberRows, rows, coveredRows));
    return [x, y];
  }

  draw(g: Game, fx: Effects, time: number, dt: number, near: BuildingId | null, hideRig: boolean): void {
    if (this.sprites.map !== g.boss.kind) {
      this.sprites = withMap(this.sprites, g.boss.kind);
      this.painting = null;
    }
    this.glide(g, dt);
    const look = LOOKS[g.boss.kind];
    const { ctx, tile, canvas } = this;
    const [tx, ty] = this.target(g);
    const follow = 1 - Math.exp(-dt * 9);
    this.camX = lerp(this.camX, tx, follow);
    this.camY = lerp(this.camY, ty, follow);
    const shakeX = (Math.sin(time * 61) + Math.sin(time * 97)) * 0.5 * fx.shake * 0.5;
    const shakeY = (Math.sin(time * 73) + Math.sin(time * 89)) * 0.5 * fx.shake * 0.5;
    // Whole pixels keep seams from showing between tiles.
    const corner = this.corner(shakeX, shakeY);
    const { left, top } = corner;

    const text = textScale(tile, this.ratio);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    const sky = { w: canvas.width, h: canvas.height, horizon: -top, camX: this.camX, tile, time };
    if (top < 0) {
      look.sky(ctx, sky);
      look.skyline(ctx, sky);
    }
    const light = lightOf(g);
    const hides = (x: number, y: number): boolean => this.fog.hides(g, x, y, light);
    this.terrain.draw(ctx, g, corner, this.sprites, time, hides);

    const toWorld = (): void => ctx.setTransform(tile, 0, 0, tile, -left, -top);
    toWorld();
    const chamberVisible = top + canvas.height > WORLD.soilRows * tile;
    if (chamberVisible && HAS_CRYSTAL[g.boss.kind]) drawHeart(ctx, time);
    if (top < tile) {
      const from = Math.max(0, Math.floor(left / tile));
      const to = Math.min(WORLD.width - 1, Math.floor((left + canvas.width) / tile));
      for (let x = from; x <= to; x++) {
        const code = getCell(g.world, x, 0);
        if (code !== CELL.empty && code !== CELL.foundation) look.growth(ctx, x, time);
      }
      drawTown(ctx, time, near, text, look);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      look.air(ctx, sky);
      toWorld();
    }
    if (chamberVisible) this.drawInSight(g, () => drawBoss(ctx, g, time));
    if (!hideRig) drawJobSites(ctx, g, time);
    drawOutposts(ctx, g, time);
    if (!hideRig) drawInWorld(ctx, g, time);
    this.drawCharges(g, time);
    // The Understudy goes over the darkness, and the rig over the Understudy.
    const isLast = chamberVisible && g.boss.kind === 'understudy' && g.boss.mode === 'fighting';
    if (!hideRig && !isLast) this.drawRigAt(g, time, dt);
    if (chamberVisible) this.drawInSight(g, () => drawBossAttacks(ctx, g, time));
    fx.draw(ctx);

    this.drawGlow(g, left, top, time, hides);
    this.fog.draw(ctx, g, corner, dt);
    toWorld();
    // These go over the darkness, or nobody could tell what comes.
    if (chamberVisible && g.boss.kind === 'listener') drawListenerSigns(ctx, g, g.boss, time);
    if (chamberVisible && g.boss.kind === 'vise') {
      drawViseSigns(ctx, g, g.boss, time);
      drawViseMarks(ctx, g.boss, { left: left / tile, right: (left + canvas.width) / tile, panels: () => this.panelsInWorld(corner) }, text);
    }
    if (chamberVisible && g.boss.kind === 'understudy') drawUnderstudyFight(ctx, g, g.boss, time);
    if (!hideRig && isLast) this.drawRigAt(g, time, dt);
    if (!hideRig && g.flip.pull < 0) {
      const { share, isEnding } = turnLeft(g);
      drawTurnClock(ctx, g.rig, share, isEnding, time);
    }
    if (!hideRig) drawOverDark(ctx, g, time);
    if (!hideRig) drawPointers(ctx, g, text, () => this.coversOfArrows(g), this.arrowPlaces, dt);
    fx.drawLabels(ctx, text, left / tile, (left + canvas.width) / tile);

    if (fx.flash > 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = `rgba(239,70,60,${fx.flash * 0.22})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  /**
   * Draws something that moves. Ground that has just left the light still fades out, but this stops right at the edge.
   * The Listener has a light of its own.
   */
  private drawInSight(g: Game, draw: () => void): void {
    const { ctx } = this;
    ctx.save();
    if (!isChamberLit(g) && g.boss.kind !== 'listener') {
      const { across, upDown } = lightOf(g);
      ctx.beginPath();
      ctx.ellipse(g.rig.x, g.rig.y, across, upDown, 0, 0, Math.PI * 2);
      ctx.clip();
    }
    draw();
    ctx.restore();
  }

  /** A charge can be out of the light of the lamp, for example once the rig flies off. So it shows wherever its cell has light, like the open shaft under the rig. */
  private drawCharges(g: Game, time: number): void {
    const { ctx } = this;
    for (const c of g.charges) {
      if (sightAt(g, Math.floor(c.x), Math.floor(c.y)) !== 'lit') continue;
      const blink = Math.sin(time * 40) > 0;
      const width = 0.24 * c.radius;
      const pull = pullOn(g, c);
      /** Fills from a line `up` above the ground it falls to, as tall as `tall` toward that ground. On the ceiling, all of it is upside down. */
      const fill = (color: string | CanvasGradient, wide: number, up: number, tall: number): void => {
        const from = c.y + pull * (RIG.halfHeight - up);
        ctx.fillStyle = color;
        ctx.fillRect(c.x - wide / 2, pull > 0 ? from : from - tall, wide, tall);
      };
      const fuse = c.y + pull * (RIG.halfHeight - 0.3);
      // The burning fuse leaves a trail, so the eye finds it on its way.
      const trail = Math.min(1.4, Math.abs(c.vy) * 0.14);
      const glow = ctx.createLinearGradient(0, fuse - pull * trail, 0, fuse);
      glow.addColorStop(0, 'rgba(255,233,168,0)');
      glow.addColorStop(1, 'rgba(255,233,168,0.6)');
      fill(glow, 0.14, 0.3 + trail, trail);
      fill('#1c1420', width + 0.1, 0.35, 0.35);
      fill('#ef6a5b', width, 0.3, 0.26);
      disc(ctx, c.x, fuse - pull * 0.05, blink ? 0.14 : 0.08);
      ctx.fillStyle = '#ffe9a8';
      ctx.fill();
    }
  }

  private drawRigAt(g: Game, time: number, dt: number): void {
    const { ctx } = this;
    const { rig } = g;
    const { action } = rig;
    const charging = action.kind === 'charging';
    const digging = action.kind === 'digging' ? action.dir : charging ? CHARGES[action.dir] : drillsBoss(g);
    const lean = rig.grounded ? 0 : clamp(rig.vx * 0.045, -0.28, 0.28);
    this.tilt = lerp(this.tilt, digging ? 0 : lean, 1 - Math.exp(-dt * 10));
    this.rolled = approach(this.rolled, g.flip.pull < 0 ? 1 : 0, dt / ROLL_TIME);
    const upright = Math.cos(this.rolled * Math.PI);
    ctx.save();
    ctx.translate(rig.x, rig.y);
    // It rolls over, and everything below is drawn as if its feet were down.
    ctx.scale(1, Math.sign(upright || 1) * Math.max(FLATTEST, Math.abs(upright)));
    if (rig.mercy > 0 && Math.sin(time * 50) > 0) ctx.globalAlpha = 0.45;
    poseRig(ctx, g, time);
    if (rig.slamming) drawBallast(ctx, slamRows(g, fallen(g)), canSmash(g, fallen(g)), time);
    if (needsAgain(g)) drawFaintArrow(ctx, time);
    drawRig(ctx, {
      facing: digging === 'left' ? -1 : digging === 'right' ? 1 : rig.facing,
      dig: digging === 'up' ? 'down' : digging,
      thrusting: rig.thrusting,
      driving: rig.driving,
      time,
      drillTier: g.upgrades.drill,
      hullTier: g.upgrades.hull,
      engineTier: g.upgrades.engine,
      tilt: this.tilt,
      tooth: canMove(g, 'cut') ? 1 - g.cut.wait / cutWait(g) : null,
      charging,
      finish: this.finish,
    });
    drawOnRig(ctx, g, time);
    ctx.restore();
  }

  /** The glow of magma, on the ground around it. The fog goes over it. */
  private drawGlow(g: Game, left: number, top: number, time: number, hides: (x: number, y: number) => boolean): void {
    const { ctx, tile, canvas, sprites } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const x0 = Math.max(0, Math.floor(left / tile) - 1);
    const x1 = Math.min(WORLD.width - 1, Math.floor((left + canvas.width) / tile) + 1);
    const y0 = Math.max(0, Math.floor(top / tile) - 1);
    const y1 = Math.floor((top + canvas.height) / tile) + 1;
    ctx.globalCompositeOperation = 'lighter';
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (getCell(g.world, x, y) !== CELL.magma || hides(x, y)) continue;
        ctx.globalAlpha = 0.34 + 0.1 * Math.sin(time * 1.7 + hash2(x, y) * 9);
        ctx.drawImage(sprites.glow, (x - 0.9) * tile - left, (y - 0.9) * tile - top, tile * 2.8, tile * 2.8);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}
