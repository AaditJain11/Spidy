import type { Vec2 } from './Spider.ts';

interface WebShot {
  tx: number;
  ty: number;
  elapsed: number;
  travelDur: number;
  fadeDur: number;
  isSpecial: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

let sharedSprite: HTMLImageElement | null = null;
let sharedSpriteLoaded = false;

function getHeroSprite(): HTMLImageElement | null {
  if (!sharedSprite && typeof Image !== 'undefined') {
    sharedSprite = new Image();
    sharedSprite.onload = () => {
      sharedSpriteLoaded = true;
    };
    sharedSprite.src = './spidy-hero.png';
  }
  return sharedSpriteLoaded ? sharedSprite : null;
}

/**
 * Draws a crisp 8-spoke scalloped comic spiderweb matching the uploaded reference:
 * 8 radial spokes extending past the outer ring, 1 inner circle, and 2 scalloped rings.
 */
function drawComicWeb(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  alpha: number,
  strokeColor: string,
  lineWidth: number,
): void {
  if (alpha <= 0.01 || radius <= 1) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const spokes = 8;
  const step = (Math.PI * 2) / spokes;

  // 8 radial spokes
  ctx.beginPath();
  for (let i = 0; i < spokes; i++) {
    const a = i * step;
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
  }
  ctx.stroke();

  // Inner circle
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.25, 0, Math.PI * 2);
  ctx.stroke();

  // Two scalloped (inward-curving) concentric rings
  for (const ringFrac of [0.52, 0.8]) {
    const r = radius * ringFrac;
    const ctrlR = r * 0.72;
    ctx.beginPath();
    for (let i = 0; i < spokes; i++) {
      const a1 = i * step;
      const a2 = (i + 1) * step;
      const midA = a1 + step * 0.5;
      const sx = cx + Math.cos(a1) * r;
      const sy = cy + Math.sin(a1) * r;
      const ex = cx + Math.cos(a2) * r;
      const ey = cy + Math.sin(a2) * r;
      const kx = cx + Math.cos(midA) * ctrlR;
      const ky = cy + Math.sin(midA) * ctrlR;
      if (i === 0) ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(kx, ky, ex, ey);
    }
    ctx.stroke();
  }

  ctx.restore();
}

// Normalized anchor points inside public/spidy-hero.png (506x588)
const ATTACH_NX = 0.549;
const ATTACH_NY = 0.01;
const HAND_NX = 0.52;
const HAND_NY = 0.31;
const HEAD_NX = 0.58;
const HEAD_NY = 0.72;
const SPRITE_ASPECT = 506 / 588;

export class SpiderHero {
  // Aim point in page coordinates (follows cursor / AutoCrawler / line-by-line sweep)
  aimX: number;
  aimY: number;
  aimVx = 0;
  aimVy = 0;
  smoothAimX: number;
  smoothAimY: number;
  maxSpeedSeen = 0;

  // Hanging Spider-Man position in page coordinates (hangs on the left beside active lines)
  heroX: number;
  heroY: number;
  heroVx = 0;
  heroVy = 0;
  swingAngle = 0;
  silkTopX: number;

  private lh: number;
  private vpWidth = 1024;
  private customHeight?: number;
  private spriteH: number;
  private spriteW: number;
  private wasPaused = false;
  private senseTimer = 0;
  private shots: WebShot[] = [];
  private time = 0;

  constructor(startX: number, startY: number, lineHeight: number, customHeight?: number) {
    this.aimX = startX;
    this.aimY = startY;
    this.smoothAimX = startX;
    this.smoothAimY = startY;

    this.lh = lineHeight;
    this.customHeight = customHeight;
    this.spriteH = customHeight ?? this.computeSpriteHeight(lineHeight, this.vpWidth);
    this.spriteW = this.spriteH * SPRITE_ASPECT;

    this.heroX = startX;
    this.heroY = startY - this.spriteH * 0.5;
    this.silkTopX = startX;

    getHeroSprite();
  }

  private computeSpriteHeight(lineHeight: number, vpWidth: number): number {
    const base = clamp(lineHeight * 3.8, 92, 120);
    if (vpWidth > 0 && vpWidth < 640) {
      return clamp(vpWidth * 0.16, 54, 76);
    }
    return base;
  }

  getWidth(): number {
    return this.spriteW;
  }

  getHeight(): number {
    return this.spriteH;
  }

  setLineHeight(lineHeight: number, customHeight?: number): void {
    this.lh = lineHeight;
    if (customHeight !== undefined) {
      this.customHeight = customHeight;
    }
    this.spriteH = this.customHeight ?? this.computeSpriteHeight(lineHeight, this.vpWidth);
    this.spriteW = this.spriteH * SPRITE_ASPECT;
  }

  setViewportWidth(vpWidth: number): void {
    this.vpWidth = vpWidth;
    if (this.customHeight === undefined) {
      this.spriteH = this.computeSpriteHeight(this.lh, vpWidth);
      this.spriteW = this.spriteH * SPRITE_ASPECT;
    }
  }

  getAim(): Vec2 {
    return { x: this.aimX, y: this.aimY };
  }

  shootWeb(targetX: number, targetY: number, delayMs: number, isSpecial: boolean): void {
    if (this.shots.length >= 48) {
      this.shots.shift();
    }
    const travelDur = clamp(0.085 + (delayMs / 1000) * 0.65, 0.085, 0.2);
    this.shots.push({
      tx: targetX,
      ty: targetY,
      elapsed: 0,
      travelDur,
      fadeDur: isSpecial ? 1.15 : 0.88,
      isSpecial,
    });
    if (isSpecial) {
      this.senseTimer = 0.9;
    }
  }

  clearShots(): void {
    this.shots = [];
    this.senseTimer = 0;
  }

  update(
    dt: number,
    target: Vec2 | null,
    speedSetting: number,
    preferredHeroX: number,
    preferredHeroY: number,
  ): void {
    this.time += dt;
    const s = clamp(speedSetting, 0, 1);

    // 1. Update aim point
    if (target) {
      if (this.wasPaused) {
        this.smoothAimX = this.aimX;
        this.smoothAimY = this.aimY;
        this.wasPaused = false;
      }

      const tau = lerp(0.14, 0.04, s);
      const alpha = 1 - Math.exp(-dt / tau);
      this.smoothAimX += (target.x - this.smoothAimX) * alpha;
      this.smoothAimY += (target.y - this.smoothAimY) * alpha;

      const omega = lerp(3.2, 11, s);
      const omegaSq = omega * omega;
      const damp = 2 * omega;
      const maxSpeed = lerp(360, 1350, s);

      const substeps = Math.max(1, Math.ceil(dt * 120));
      const subDt = dt / substeps;
      for (let i = 0; i < substeps; i++) {
        const ax = omegaSq * (this.smoothAimX - this.aimX) - damp * this.aimVx;
        const ay = omegaSq * (this.smoothAimY - this.aimY) - damp * this.aimVy;
        this.aimVx += ax * subDt;
        this.aimVy += ay * subDt;

        const spd = Math.hypot(this.aimVx, this.aimVy);
        if (spd > maxSpeed) {
          const sc = maxSpeed / spd;
          this.aimVx *= sc;
          this.aimVy *= sc;
        }
        this.aimX += this.aimVx * subDt;
        this.aimY += this.aimVy * subDt;
      }

      if (
        Math.hypot(this.smoothAimX - this.aimX, this.smoothAimY - this.aimY) < 0.75 &&
        Math.hypot(this.aimVx, this.aimVy) < 6
      ) {
        this.aimVx = 0;
        this.aimVy = 0;
      }
    } else {
      this.wasPaused = true;
      const decay = Math.exp(-9 * dt);
      this.aimVx *= decay;
      this.aimVy *= decay;
      if (Math.hypot(this.aimVx, this.aimVy) < 4) {
        this.aimVx = 0;
        this.aimVy = 0;
      }
      this.aimX += this.aimVx * dt;
      this.aimY += this.aimVy * dt;
    }

    const aimSpd = Math.hypot(this.aimVx, this.aimVy);
    if (aimSpd > this.maxSpeedSeen) {
      this.maxSpeedSeen = aimSpd;
    }

    // 2. Hanging Spider-Man glides smoothly along the left margin beside the active line
    const heroOmega = lerp(2.8, 6.8, s);
    const heroOmegaSq = heroOmega * heroOmega;
    const heroDamp = 2 * heroOmega;

    const idleBob = Math.sin(this.time * 2.0) * (this.lh * 0.14);
    const wantHeroX = preferredHeroX;
    const wantHeroY = preferredHeroY + idleBob;

    const hSub = Math.max(1, Math.ceil(dt * 120));
    const hDt = dt / hSub;
    for (let i = 0; i < hSub; i++) {
      const hax = heroOmegaSq * (wantHeroX - this.heroX) - heroDamp * this.heroVx;
      const hay = heroOmegaSq * (wantHeroY - this.heroY) - heroDamp * this.heroVy;
      this.heroVx += hax * hDt;
      this.heroVy += hay * hDt;
      this.heroX += this.heroVx * hDt;
      this.heroY += this.heroVy * hDt;
    }

    // Pendulum swing tilt from horizontal velocity
    const targetSwing = clamp(-this.heroVx / 700, -0.3, 0.3);
    this.swingAngle += (targetSwing - this.swingAngle) * (1 - Math.exp(-10 * dt));

    // Top web anchor lags behind horizontal swing
    this.silkTopX += (this.heroX - this.silkTopX) * (1 - Math.exp(-dt / 0.28));

    // 3. Spider-Sense timer
    if (this.senseTimer > 0) {
      this.senseTimer = Math.max(0, this.senseTimer - dt);
    }

    // 4. Advance web shots
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const shot = this.shots[i];
      shot.elapsed += dt;
      if (shot.elapsed >= shot.travelDur + shot.fadeDur) {
        this.shots.splice(i, 1);
      }
    }
  }

  private getSpritePoint(
    localNx: number,
    localNy: number,
    offsetX: number,
    offsetY: number,
  ): Vec2 {
    const cx = this.heroX - offsetX;
    const cy = this.heroY - offsetY;
    const dx = (localNx - ATTACH_NX) * this.spriteW;
    const dy = (localNy - ATTACH_NY) * this.spriteH;
    const cos = Math.cos(this.swingAngle);
    const sin = Math.sin(this.swingAngle);
    return {
      x: cx + dx * cos - dy * sin,
      y: cy + dx * sin + dy * cos,
    };
  }

  draw(
    ctx: CanvasRenderingContext2D,
    offsetX: number,
    offsetY: number,
    silkTopYPage: number,
  ): void {
    const attachScreenX = this.heroX - offsetX;
    const attachScreenY = this.heroY - offsetY;
    const topX = this.silkTopX - offsetX;
    const topY = silkTopYPage - offsetY;
    const hand = this.getSpritePoint(HAND_NX, HAND_NY, offsetX, offsetY);

    ctx.save();

    // 1. Anchor 8-spoke comic web at the top + hanging silk thread down to Spider-Man
    if (attachScreenY > topY) {
      drawComicWeb(ctx, topX, topY + 2, 34, 0.24, '#181614', 1.15);

      const midX = lerp(topX, attachScreenX, 0.45);
      const midY = lerp(topY, attachScreenY, 0.5);

      ctx.strokeStyle = 'rgba(22, 20, 18, 0.88)';
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(topX, topY);
      ctx.quadraticCurveTo(midX, midY, attachScreenX, attachScreenY + 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(28, 25, 22, 0.42)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const segs = 12;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const bx = (1 - t) * (1 - t) * topX + 2 * (1 - t) * t * midX + t * t * attachScreenX;
        const by = (1 - t) * (1 - t) * topY + 2 * (1 - t) * t * midY + t * t * attachScreenY;
        const wave = Math.sin(t * Math.PI * 5 + this.time * 1.5) * 2.4 * Math.sin(t * Math.PI);
        if (i === 0) ctx.moveTo(bx + wave, by);
        else ctx.lineTo(bx + wave, by);
      }
      ctx.stroke();
    }

    // 2. Active shot web strands + 8-spoke scalloped comic web at each hit word
    for (const shot of this.shots) {
      const tx = shot.tx - offsetX;
      const ty = shot.ty - offsetY;
      const travelP = clamp(shot.elapsed / shot.travelDur, 0, 1);
      const easedP = 1 - Math.pow(1 - travelP, 2);
      const fadeP =
        shot.elapsed > shot.travelDur
          ? 1 - clamp((shot.elapsed - shot.travelDur) / shot.fadeDur, 0, 1)
          : 1;

      const curX = lerp(hand.x, tx, easedP);
      const curY = lerp(hand.y, ty, easedP);

      const ctrlX = lerp(hand.x, curX, 0.5) + (tx - hand.x) * 0.04;
      const ctrlY = lerp(hand.y, curY, 0.5) - 10 * (1 - easedP);

      // White halo for contrast over text
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.82 * fadeP})`;
      ctx.lineWidth = shot.isSpecial ? 3.4 : 2.5;
      ctx.beginPath();
      ctx.moveTo(hand.x, hand.y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, curX, curY);
      ctx.stroke();

      // Dark comic ink strand
      ctx.strokeStyle = shot.isSpecial
        ? `rgba(111, 74, 48, ${0.88 * fadeP})`
        : `rgba(24, 22, 20, ${0.72 * fadeP})`;
      ctx.lineWidth = shot.isSpecial ? 1.65 : 1.15;
      ctx.beginPath();
      ctx.moveTo(hand.x, hand.y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, curX, curY);
      ctx.stroke();

      // 8-spoke scalloped comic spiderweb bloom on impact (matches uploaded reference)
      if (travelP >= 0.72) {
        const bloom = clamp((travelP - 0.72) / 0.28, 0, 1);
        const maxR = shot.isSpecial ? 22 : 14.5;
        const r = maxR * (0.35 + 0.65 * bloom);
        const webColor = shot.isSpecial ? '#6f4a30' : '#181614';
        drawComicWeb(ctx, tx, ty, r + 1.5, fadeP * 0.55, '#ffffff', 2.2);
        drawComicWeb(ctx, tx, ty, r, fadeP * 0.85, webColor, shot.isSpecial ? 1.35 : 1.05);
      }
    }

    // 3. Spider-Sense golden pulse behind head when special marks hit
    if (this.senseTimer > 0) {
      const head = this.getSpritePoint(HEAD_NX, HEAD_NY, offsetX, offsetY);
      const pulse = Math.sin((this.senseTimer / 0.9) * Math.PI);
      const rad = this.spriteW * 0.58 * (1 + 0.15 * pulse);
      const grad = ctx.createRadialGradient(head.x, head.y, rad * 0.2, head.x, head.y, rad);
      grad.addColorStop(0, `rgba(255, 225, 55, ${0.42 * pulse})`);
      grad.addColorStop(1, 'rgba(255, 225, 55, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(head.x, head.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Draw Spider-Man sprite hanging & swinging around top attach point
    const sprite = getHeroSprite();
    if (sprite) {
      ctx.save();
      ctx.translate(attachScreenX, attachScreenY);
      ctx.rotate(this.swingAngle);
      ctx.drawImage(
        sprite,
        -ATTACH_NX * this.spriteW,
        -ATTACH_NY * this.spriteH,
        this.spriteW,
        this.spriteH,
      );
      ctx.restore();
    }

    ctx.restore();
  }
}
