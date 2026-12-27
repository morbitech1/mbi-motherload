import { WORLD } from '../config';
import type { BuildingId } from '../data/buildings';
import type { Game } from '../sim/state';
import { CELL, tileOf } from '../sim/tiles';
import { getCell, isSolid } from '../sim/world';
import { coveredByControls } from '../ui/touch';
import { clamp, hash2, lerp, pick, smoothstep } from '../util';
import type { Ctx } from './canvas';
import { disc } from './canvas';
import type { Effects } from './fx';
import { PATCH, blendAt, buildGroundSprites, type GroundSprites } from './ground';
import { drawJobSites } from './jobArt';
import { drawOutposts } from './outpostArt';
import { drawPointers } from './pointers';
import { drawHeart, drawKeeper, drawKeeperAttacks } from './keeperArt';
import { drawRig } from './rigArt';
import { lowestMiddle, tileSize, townLift } from './view';
import { drawSky } from './sky';
import { drawLichen, drawTown } from './town';

export class Scene {
  private readonly ctx: Ctx;
  private sprites: GroundSprites;
  private tile = 0;
  private camX: number = WORLD.spawnX;
  private camY = -2;
  private tilt = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot draw to a 2D canvas');
    this.ctx = ctx;
    this.sprites = this.resize();
  }

  /** Matches the canvas to the window and repaints the textures if the tile size changed. */
  resize(): GroundSprites {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, Math.round(window.innerWidth * ratio));
    const h = Math.max(240, Math.round(window.innerHeight * ratio));
    this.canvas.width = w;
    this.canvas.height = h;
    const tile = tileSize(w, h);
    if (tile !== this.tile) {
      this.tile = tile;
      this.sprites = buildGroundSprites(tile);
    }
    return this.sprites;
  }

  snapTo(g: Game): void {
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

  private target(g: Game): [number, number] {
    const halfW = this.canvas.width / this.tile / 2;
    const halfH = this.canvas.height / this.tile / 2;
    const { rig } = g;
    // Show more sky when the rig is in town.
    const rows = halfH * 2;
    const { sides, bottom } = coveredByControls();
    const coveredRows = (bottom / window.innerHeight) * rows;
    const coveredColumns = (sides / window.innerWidth) * halfW * 2;
    const lift = lerp(-townLift(rows, coveredRows), 0, smoothstep(0, 7, rig.y));
    // Shows some rock beyond the edges of the world, so the rig never stands behind the controls.
    const x = halfW * 2 >= WORLD.width ? WORLD.width / 2 : clamp(rig.x, halfW - coveredColumns, WORLD.width - halfW + coveredColumns);
    const y = clamp(rig.y + lift, -WORLD.skyCeiling, lowestMiddle(WORLD.soilRows + WORLD.chamberRows, rows, coveredRows));
    return [x, y];
  }

  draw(g: Game, fx: Effects, time: number, dt: number, near: BuildingId | null, hideRig: boolean): void {
    const { ctx, tile, canvas } = this;
    const [tx, ty] = this.target(g);
    const follow = 1 - Math.exp(-dt * 9);
    this.camX = lerp(this.camX, tx, follow);
    this.camY = lerp(this.camY, ty, follow);
    const shakeX = (Math.sin(time * 61) + Math.sin(time * 97)) * 0.5 * fx.shake * 0.5;
    const shakeY = (Math.sin(time * 73) + Math.sin(time * 89)) * 0.5 * fx.shake * 0.5;
    // Whole pixels keep seams from showing between tiles.
    const { left, top } = this.corner(shakeX, shakeY);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    if (top < 0) drawSky(ctx, canvas.width, canvas.height, -top, this.camX, tile, time);
    this.drawGround(g, left, top, time);

    const toWorld = (): void => ctx.setTransform(tile, 0, 0, tile, -left, -top);
    toWorld();
    if (top < tile) {
      const from = Math.max(0, Math.floor(left / tile));
      const to = Math.min(WORLD.width - 1, Math.floor((left + canvas.width) / tile));
      for (let x = from; x <= to; x++) {
        const code = getCell(g.world, x, 0);
        if (code !== CELL.empty && code !== CELL.foundation) drawLichen(ctx, x);
      }
      drawTown(ctx, time, near);
    }
    const chamberVisible = top + canvas.height > WORLD.soilRows * tile;
    if (chamberVisible) drawKeeper(ctx, g.keeper, time);
    if (!hideRig) drawJobSites(ctx, g, time);
    drawOutposts(ctx, g, time);
    this.drawCharges(g, time);
    if (!hideRig) this.drawRigAt(g, time, dt);
    if (chamberVisible) drawKeeperAttacks(ctx, g.keeper, time);
    fx.draw(ctx);

    this.drawDarkness(g, left, top, time);
    toWorld();
    if (!hideRig) drawPointers(ctx, g);
    fx.drawLabels(ctx);

    if (fx.flash > 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = `rgba(239,70,60,${fx.flash * 0.22})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  private drawGround(g: Game, left: number, top: number, time: number): void {
    const { ctx, tile, canvas, sprites } = this;
    const { world } = g;
    const x0 = Math.floor(left / tile);
    const x1 = Math.floor((left + canvas.width) / tile);
    const y0 = Math.max(0, Math.floor(top / tile));
    const y1 = Math.floor((top + canvas.height) / tile);
    const edge = Math.max(1, Math.round(tile * 0.05));

    const patch = (sheets: readonly HTMLCanvasElement[], index: number, x: number, y: number, sx: number, sy: number): void => {
      const u = (((x % PATCH) + PATCH) % PATCH) * tile;
      const v = (y % PATCH) * tile;
      ctx.drawImage(pick(sheets, index), u, v, tile, tile, sx, sy, tile, tile);
    };

    for (let y = y0; y <= y1; y++) {
      const { index, next, amount } = blendAt(y);
      for (let x = x0; x <= x1; x++) {
        const sx = x * tile - left;
        const sy = y * tile - top;
        const code = getCell(world, x, y);
        const sheets = code === CELL.empty ? sprites.wall : sprites.soil;
        patch(sheets, index, x, y, sx, sy);
        if (amount > 0) {
          ctx.globalAlpha = amount;
          patch(sheets, next, x, y, sx, sy);
          ctx.globalAlpha = 1;
        }
        if (code !== CELL.empty) this.drawTileFace(code, x, y, sx, sy, time);
      }
    }

    if (y1 >= world.soilRows) {
      ctx.setTransform(tile, 0, 0, tile, -left, -top);
      drawHeart(ctx, time);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    // Tunnel edges go on top, so they cover the seams between neighboring tiles.
    for (let y = y0; y <= y1; y++) {
      const { index, next, amount } = blendAt(y);
      const corners = pick(sprites.corners, amount > 0.5 ? next : index);
      for (let x = x0; x <= x1; x++) {
        if (isSolid(world, x, y)) continue;
        const sx = x * tile - left;
        const sy = y * tile - top;
        const up = isSolid(world, x, y - 1);
        const down = isSolid(world, x, y + 1);
        const west = isSolid(world, x - 1, y);
        const east = isSolid(world, x + 1, y);
        for (let i = 1; i <= 3; i++) {
          const depth = Math.round(tile * 0.09 * i);
          ctx.fillStyle = 'rgba(0,0,0,0.13)';
          if (up) ctx.fillRect(sx, sy, tile, depth);
          if (west) ctx.fillRect(sx, sy, depth, tile);
          if (east) ctx.fillRect(sx + tile - depth, sy, depth, tile);
        }
        if (down) {
          ctx.fillStyle = 'rgba(255,235,215,0.3)';
          ctx.fillRect(sx, sy + tile - edge, tile, edge);
        }
        const spots = [
          [up && west, 0, 0], [up && east, 1, 0], [down && east, 1, 1], [down && west, 0, 1],
        ] as const;
        for (const [turn, [show, cx, cy]] of spots.entries()) {
          if (!show) continue;
          const sprite = pick(corners, turn);
          ctx.drawImage(sprite, sx + cx * (tile - sprite.width), sy + cy * (tile - sprite.height));
        }
      }
    }
  }

  private drawTileFace(code: number, x: number, y: number, sx: number, sy: number, time: number): void {
    const { ctx, tile, sprites } = this;
    const t = tileOf(code);
    switch (t.kind) {
      case 'ore': {
        const sheet = pick(sprites.ores, t.index);
        ctx.drawImage(pick(sheet, Math.floor(hash2(x, y, 3) * sheet.length)), sx, sy);
        return;
      }
      case 'relic': ctx.drawImage(pick(sprites.relics, t.index), sx, sy); return;
      case 'echo': {
        ctx.globalAlpha = 0.8 + Math.sin(time * 2.6 + x) * 0.2;
        ctx.drawImage(sprites.echo, sx, sy);
        ctx.globalAlpha = 1;
        return;
      }
      case 'rock': {
        const sheet = pick(sprites.rocks, t.index);
        ctx.drawImage(pick(sheet, Math.floor(hash2(x, y, 4) * sheet.length)), sx, sy);
        return;
      }
      case 'magma': ctx.drawImage(sprites.magma, sx, sy); return;
      case 'gas': {
        // Faint bubbles are the only warning.
        ctx.fillStyle = 'rgba(216,255,170,0.3)';
        for (let i = 0; i < 3; i++) {
          const rise = (time * (0.16 + hash2(x + i, y, 6) * 0.12) + hash2(x, y + i, 7)) % 1;
          ctx.globalAlpha = Math.sin(rise * Math.PI);
          disc(ctx, sx + tile * (0.25 + 0.5 * hash2(x, y, i + 10)), sy + tile * (0.85 - rise * 0.7), tile * 0.03);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        return;
      }
      case 'foundation':
        ctx.fillStyle = '#8d8598';
        ctx.fillRect(sx, sy, tile, tile * 0.42);
        ctx.fillStyle = '#b3aabd';
        ctx.fillRect(sx, sy, tile, tile * 0.1);
        ctx.fillStyle = 'rgba(29,22,38,0.4)';
        ctx.fillRect(sx, sy + tile * 0.42, tile, tile * 0.05);
        ctx.fillRect(sx, sy + tile * 0.1, Math.max(1, tile * 0.03), tile * 0.32);
        return;
      case 'bedrock':
        ctx.fillStyle = 'rgba(12,8,18,0.62)';
        ctx.fillRect(sx, sy, tile, tile);
        return;
      case 'soil':
      case 'empty':
        return;
      default: {
        const _exhaustive: never = t;
        return _exhaustive;
      }
    }
  }

  private drawCharges(g: Game, time: number): void {
    const { ctx } = this;
    for (const c of g.charges) {
      const blink = Math.sin(time * 40) > 0;
      ctx.fillStyle = '#ef6a5b';
      ctx.fillRect(c.x - 0.12 * c.radius, c.y + 0.1, 0.24 * c.radius, 0.22);
      disc(ctx, c.x, c.y + 0.05, blink ? 0.12 : 0.06);
      ctx.fillStyle = '#ffe9a8';
      ctx.fill();
    }
  }

  private drawRigAt(g: Game, time: number, dt: number): void {
    const { ctx } = this;
    const { rig } = g;
    const digging = rig.action.kind === 'digging' ? rig.action.dir : null;
    const drillingKeeper = rig.onKeeper && g.keeper.mode === 'fighting';
    const lean = rig.grounded ? 0 : clamp(rig.vx * 0.045, -0.28, 0.28);
    this.tilt = lerp(this.tilt, digging ? 0 : lean, 1 - Math.exp(-dt * 10));
    ctx.save();
    ctx.translate(rig.x, rig.y);
    if (rig.mercy > 0 && Math.sin(time * 50) > 0) ctx.globalAlpha = 0.45;
    drawRig(ctx, {
      facing: digging === 'left' ? -1 : digging === 'right' ? 1 : rig.facing,
      dig: digging ?? (drillingKeeper ? 'down' : null),
      thrusting: rig.thrusting,
      driving: rig.driving,
      time,
      drillTier: g.upgrades.drill,
      hullTier: g.upgrades.hull,
      engineTier: g.upgrades.engine,
      tilt: this.tilt,
    });
    ctx.restore();
  }

  /** Dims everything outside the lamp, then adds the glow of magma back on top. */
  private drawDarkness(g: Game, left: number, top: number, time: number): void {
    const { ctx, tile, canvas, sprites } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const { rig } = g;
    const inChamber = smoothstep(WORLD.soilRows - 3, WORLD.soilRows + 2, rig.y);
    const dark = smoothstep(1, 34, rig.y) * lerp(0.62, 0.2, inChamber);
    if (dark > 0.01) {
      const cx = rig.x * tile - left;
      const cy = rig.y * tile - top;
      const lamp = ctx.createRadialGradient(cx, cy, tile * 2.2, cx, cy, tile * 9.5);
      lamp.addColorStop(0, 'rgba(8,4,14,0)');
      lamp.addColorStop(0.5, `rgba(8,4,14,${dark * 0.55})`);
      lamp.addColorStop(1, `rgba(8,4,14,${dark})`);
      ctx.fillStyle = lamp;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const x0 = Math.max(0, Math.floor(left / tile) - 1);
    const x1 = Math.min(WORLD.width - 1, Math.floor((left + canvas.width) / tile) + 1);
    const y0 = Math.max(0, Math.floor(top / tile) - 1);
    const y1 = Math.floor((top + canvas.height) / tile) + 1;
    ctx.globalCompositeOperation = 'lighter';
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (getCell(g.world, x, y) !== CELL.magma) continue;
        ctx.globalAlpha = 0.34 + 0.1 * Math.sin(time * 1.7 + hash2(x, y) * 9);
        ctx.drawImage(sprites.glow, (x - 0.9) * tile - left, (y - 0.9) * tile - top, tile * 2.8, tile * 2.8);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}
