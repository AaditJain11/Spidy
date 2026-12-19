import type { Vec2 } from '../spider/Spider.ts';

interface CrawlBlock {
  idx: number;
  el: HTMLElement;
  kind: 'text' | 'eq';
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Waypoint {
  x: number;
  y: number;
  speedMult: number;
  pauseAfter: number;
  blockIdx: number;
  bandIdx: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class AutoCrawler {
  private sheetEl: HTMLElement;
  private articleEl: HTMLElement;
  private blocks: CrawlBlock[] = [];
  private waypoints: Waypoint[] = [];
  private wpIdx = 0;

  private active = false;
  private finished = false;
  private wx = 0;
  private wy = 0;
  private wAngle = 0;
  private pauseTimer = 0;
  private breathPhase = 0;
  private rng = mulberry32(0x9a1b2c3d);
  private lh = 29;

  constructor(sheetEl: HTMLElement, articleEl: HTMLElement, lineHeight: number) {
    this.sheetEl = sheetEl;
    this.articleEl = articleEl;
    this.lh = lineHeight;
    this.measureBlocks();
  }

  measureBlocks(): void {
    const sheetRect = this.sheetEl.getBoundingClientRect();
    const els = Array.from(
      this.articleEl.querySelectorAll<HTMLElement>(
        '.paper-authors, .paper-notices p, .paper-p, .paper-eq',
      ),
    );

    this.blocks = [];
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      const isEq = el.classList.contains('paper-eq');
      const targetEl = isEq ? ((el.querySelector('math') as HTMLElement | null) ?? el) : el;
      const r = targetEl.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      this.blocks.push({
        idx: this.blocks.length,
        el,
        kind: isEq ? 'eq' : 'text',
        x: r.left - sheetRect.left,
        y: r.top - sheetRect.top,
        w: r.width,
        h: r.height,
      });
    }
  }

  onLayoutChanged(newLineHeight: number): void {
    const prevBlockIdx = this.waypoints[this.wpIdx]?.blockIdx ?? 0;
    const prevBandIdx = this.waypoints[this.wpIdx]?.bandIdx ?? 0;
    this.lh = newLineHeight;
    this.measureBlocks();
    if (this.active && !this.finished) {
      this.buildWaypointsFrom(prevBlockIdx, prevBandIdx);
      const wp = this.waypoints[0];
      if (wp) {
        this.wx = wp.x;
        this.wy = wp.y;
      }
    }
  }

  onReflow(deltaY: number): void {
    // Re-measure blocks and shift walker y if below change
    const curBlockIdx = this.waypoints[this.wpIdx]?.blockIdx ?? 0;
    const curBandIdx = this.waypoints[this.wpIdx]?.bandIdx ?? 0;
    this.measureBlocks();
    if (this.active && !this.finished) {
      this.wy += deltaY * 0.5;
      this.buildWaypointsFrom(curBlockIdx, curBandIdx);
    }
  }

  start(spiderX: number, spiderY: number, spiderAngle: number, lineHeight: number): void {
    this.lh = lineHeight;
    this.measureBlocks();
    this.active = true;
    this.finished = false;
    this.wx = spiderX;
    this.wy = spiderY;
    this.wAngle = spiderAngle;
    this.pauseTimer = 0;

    if (this.blocks.length === 0) {
      this.finished = true;
      return;
    }

    // Find block under or nearest to spiderY
    let bestBlockIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (spiderY >= b.y && spiderY <= b.y + b.h) {
        bestBlockIdx = i;
        bestDist = 0;
        break;
      }
      const d = spiderY < b.y ? b.y - spiderY : spiderY - (b.y + b.h);
      if (d < bestDist) {
        bestDist = d;
        bestBlockIdx = i;
      }
    }

    // Find band inside that block closest to spiderY
    const block = this.blocks[bestBlockIdx];
    const bands = this.computeBandYs(block);
    let bestBandIdx = 0;
    let bestBandDist = Infinity;
    for (let j = 0; j < bands.length; j++) {
      const d = Math.abs(bands[j] - spiderY);
      if (d < bestBandDist) {
        bestBandDist = d;
        bestBandIdx = j;
      }
    }

    this.buildWaypointsFrom(bestBlockIdx, bestBandIdx);
  }

  stop(): void {
    this.active = false;
  }

  isActive(): boolean {
    return this.active;
  }

  private computeBandYs(block: CrawlBlock): number[] {
    if (block.kind === 'eq' || block.h <= this.lh * 2.2) {
      return [block.y + block.h * 0.5];
    }
    const bandStep = 2.8 * this.lh;
    const minY = block.y + Math.min(block.h * 0.5, 0.85 * this.lh);
    const maxY = block.y + block.h - Math.min(block.h * 0.5, 0.55 * this.lh);
    const ys: number[] = [];
    for (let y = minY; y <= maxY + 0.1; y += bandStep) {
      const jitter = (this.rng() * 2 - 1) * 0.22 * this.lh;
      ys.push(clamp(y + jitter, block.y + 0.3 * this.lh, block.y + block.h - 0.3 * this.lh));
    }
    if (ys.length === 0) {
      ys.push(block.y + block.h * 0.5);
    } else if (maxY - ys[ys.length - 1] > 1.4 * this.lh) {
      ys.push(maxY);
    }
    return ys;
  }

  private buildSweepPoints(block: CrawlBlock, bandY: number, bandIdx: number): Waypoint[] {
    const padLeft = block.w * lerp(0.01, 0.07, this.rng());
    const padRight = block.w * lerp(0.01, 0.07, this.rng());
    const startX = block.x + padLeft;
    const endX = Math.max(startX + 12, block.x + block.w - padRight);

    const pts: Waypoint[] = [];
    let x = startX;
    while (x < endX - 40) {
      const drift = (this.rng() * 2 - 1) * 0.9 * this.lh;
      const wy = clamp(bandY + drift, block.y, block.y + block.h);
      pts.push({
        x,
        y: wy,
        speedMult: 1,
        pauseAfter: 0,
        blockIdx: block.idx,
        bandIdx,
      });
      x += lerp(120, 200, this.rng());
    }

    const endDrift = (this.rng() * 2 - 1) * 0.9 * this.lh;
    const pauseAfter = this.rng() < 0.15 ? lerp(0.15, 0.45, this.rng()) : 0;
    pts.push({
      x: endX,
      y: clamp(bandY + endDrift, block.y, block.y + block.h),
      speedMult: 1,
      pauseAfter,
      blockIdx: block.idx,
      bandIdx,
    });
    return pts;
  }

  private buildWaypointsFrom(startBlockIdx: number, startBandIdx: number): void {
    this.waypoints = [];
    this.wpIdx = 0;

    let prevEnd: Waypoint | null = null;

    for (let bi = startBlockIdx; bi < this.blocks.length; bi++) {
      const block = this.blocks[bi];
      const bandYs = this.computeBandYs(block);
      const firstBand = bi === startBlockIdx ? Math.min(startBandIdx, bandYs.length - 1) : 0;

      for (let b = firstBand; b < bandYs.length; b++) {
        const sweep = this.buildSweepPoints(block, bandYs[b], b);
        if (sweep.length === 0) continue;

        if (prevEnd) {
          const nextStart = sweep[0];
          const midX = (prevEnd.x + nextStart.x) * 0.5 + (this.rng() * 2 - 1) * 32;
          const midY = (prevEnd.y + nextStart.y) * 0.5 + lerp(0.35, 0.85, this.rng()) * this.lh;
          this.waypoints.push({
            x: midX,
            y: midY,
            speedMult: 1.3,
            pauseAfter: 0,
            blockIdx: block.idx,
            bandIdx: b,
          });
          // Mark arrival leg of return sweep slightly faster too
          sweep[0].speedMult = 1.3;
        }

        this.waypoints.push(...sweep);
        prevEnd = sweep[sweep.length - 1];
      }
    }

    if (this.waypoints.length === 0) {
      this.finished = true;
    }
  }

  update(dt: number, speedSetting: number): Vec2 | null {
    if (!this.active || this.finished) return null;

    if (this.pauseTimer > 0) {
      this.pauseTimer -= dt;
      return null;
    }

    if (this.wpIdx >= this.waypoints.length) {
      this.finished = true;
      return null;
    }

    const wp = this.waypoints[this.wpIdx];
    const dx = wp.x - this.wx;
    const dy = wp.y - this.wy;
    const dist = Math.hypot(dx, dy);

    const arriveRadius = this.wpIdx === this.waypoints.length - 1 ? 8 : 18;
    if (dist < arriveRadius) {
      if (wp.pauseAfter > 0) {
        this.pauseTimer = wp.pauseAfter;
      }
      this.wpIdx += 1;
      if (this.wpIdx >= this.waypoints.length) {
        this.finished = true;
        return null;
      }
      return { x: this.wx, y: this.wy };
    }

    const wantAngle = Math.atan2(dy, dx);
    const angDiff = Math.atan2(
      Math.sin(wantAngle - this.wAngle),
      Math.cos(wantAngle - this.wAngle),
    );
    const maxTurnRate = 4 * (1 + 140 / Math.max(dist, 20));
    const maxStep = maxTurnRate * dt;
    this.wAngle += clamp(angDiff, -maxStep, maxStep);

    this.breathPhase += dt * 1.4;
    const breathFactor = 1 + 0.14 * Math.sin(this.breathPhase);
    const wobble = Math.sin(this.breathPhase * 2.3) * 0.12;

    const basePace = (240 + 280 * clamp(speedSetting, 0, 1)) * wp.speedMult;
    const turnFactor = lerp(1.0, 0.45, clamp(Math.abs(angDiff) / 1.4, 0, 1));
    const arriveFactor = clamp(dist / 45, 0.35, 1.0);
    const pace = basePace * turnFactor * arriveFactor * breathFactor;

    const moveAngle = this.wAngle + wobble;
    this.wx += Math.cos(moveAngle) * pace * dt;
    this.wy += Math.sin(moveAngle) * pace * dt;

    return { x: this.wx, y: this.wy };
  }
}
