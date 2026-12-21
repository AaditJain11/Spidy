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

// Normalized anchor points inside public/spidy-hero.png (506x588)
const ATTACH_NX = 0.549;
const ATTACH_NY = 0.01;
const HAND_NX = 0.52;
const HAND_NY = 0.31;
const HEAD_NX = 0.58;
const HEAD_NY = 0.72;
const SPRITE_ASPECT = 506 / 588;

export class SpiderHero {
  // Aim point in page coordinates (follows cursor / AutoCrawler, marks words)
  aimX: number;
  aimY: number;
  aimVx = 0;
  aimVy = 0;
  smoothAimX: number;
  smoothAimY: number;
  maxSpeedSeen = 0;

  // Hanging Spider-Man position in page coordinates (swings above reading zone)
  heroX: number;
  heroY: number;
  heroVx = 0;
  heroVy = 0;
  swingAngle = 0;
  silkTopX: number;

  private lh: number;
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
    this.spriteH = customHeight ?? clamp(lineHeight * 4.0, 96, 128);
    this.spriteW = this.spriteH * SPRITE_ASPECT;

    this.heroX = startX;
    this.heroY = startY - this.spriteH * 0.85;
    this.silkTopX = startX;

    // Trigger image preload immediately
    getHeroSprite();
  }

  setLineHeight(lineHeight: number, customHeight?: number): void {
    this.lh = lineHeight;
    this.spriteH = customHeight ?? clamp(lineHeight * 4.0, 96, 128);
    this.spriteW = this.spriteH * SPRITE_ASPECT;
  }

  getAim(): Vec2 {
    return { x: this.aimX, y: this.aimY };
  }

  shootWeb(targetX: number, targetY: number, delayMs: number, isSpecial: boolean): void {
    if (this.shots.length >= 64) {
      this.shots.shift();
    }
    const travelDur = clamp(0.075 + (delayMs / 1000) * 0.65, 0.075, 0.18);
    this.shots.push({
      tx: targetX,
      ty: targetY,
      elapsed: 0,
      travelDur,
      fadeDur: isSpecial ? 0.85 : 0.62,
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
    preferredHangPageY: number,
  ): void {
    this.time += dt;
    const s = clamp(speedSetting, 0, 1);

    // 1. Update aim point (smooth critically damped spring toward cursor / AutoCrawler)
    if (target) {
      if (this.wasPaused) {
        this.smoothAimX = this.aimX;
        this.smoothAimY = this.aimY;
        this.wasPaused = false;
      }

      const tau = lerp(0.12, 0.035, s);
      const alpha = 1 - Math.exp(-dt / tau);
      this.smoothAimX += (target.x - this.smoothAimX) * alpha;
      this.smoothAimY += (target.y - this.smoothAimY) * alpha;

      const omega = lerp(3.5, 11, s);
      const omegaSq = omega * omega;
      const damp = 2 * omega;
      const maxSpeed = lerp(420, 1350, s);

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

    // 2. Hanging Spider-Man follows horizontally and hangs above the target line
    const heroOmega = lerp(3.4, 7.5, s);
    const heroOmegaSq = heroOmega * heroOmega;
    const heroDamp = 2 * heroOmega;

    // Gentle idle bob
    const idleBob = Math.sin(this.time * 2.1) * (this.lh * 0.14);
    const wantHeroX = this.aimX;
    const wantHeroY = preferredHangPageY + idleBob;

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
    const targetSwing = clamp(-this.heroVx / 820, -0.34, 0.34);
    this.swingAngle += (targetSwing - this.swingAngle) * (1 - Math.exp(-10 * dt));

    // Top web anchor lags behind horizontal swing (0.28s)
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
    // Rotate around the top web attach point (ATTACH_NX, ATTACH_NY)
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

    // 1. Dynamic sketchy comic web thread + anchor web from top edge of viewport to his hands
    if (attachScreenY > topY) {
      const midX = lerp(topX, attachScreenX, 0.45);
      const midY = lerp(topY, attachScreenY, 0.5);

      // Anchor web fan at the top edge where his silk thread attaches
      ctx.strokeStyle = 'rgba(28, 25, 22, 0.28)';
      ctx.lineWidth = 1;
      for (const spread of [-58, -32, 32, 58]) {
        ctx.beginPath();
        ctx.moveTo(topX + spread, topY);
        ctx.quadraticCurveTo(topX + spread * 0.35, topY + 24, topX, topY + 34);
        ctx.stroke();
      }
      for (const ringY of [12, 24]) {
        ctx.beginPath();
        ctx.moveTo(topX - ringY * 1.9, topY + ringY * 0.25);
        ctx.quadraticCurveTo(topX, topY + ringY, topX + ringY * 1.9, topY + ringY * 0.25);
        ctx.stroke();
      }

      ctx.strokeStyle = 'rgba(22, 20, 18, 0.88)';
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(topX, topY);
      ctx.quadraticCurveTo(midX, midY, attachScreenX, attachScreenY + 2);
      ctx.stroke();

      // Secondary wispy intertwined ink strand along the main web line
      ctx.strokeStyle = 'rgba(28, 25, 22, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const segs = 12;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const bx = (1 - t) * (1 - t) * topX + 2 * (1 - t) * t * midX + t * t * attachScreenX;
        const by = (1 - t) * (1 - t) * topY + 2 * (1 - t) * t * midY + t * t * attachScreenY;
        const wave = Math.sin(t * Math.PI * 5 + this.time * 1.5) * 2.6 * Math.sin(t * Math.PI);
        if (i === 0) ctx.moveTo(bx + wave, by);
        else ctx.lineTo(bx + wave, by);
      }
      ctx.stroke();
    }

    // 2. Active shot web strands from Spider-Man's hands to target words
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

      // Slight arc on shot web strand
      const ctrlX = lerp(hand.x, curX, 0.5) + (tx - hand.x) * 0.05;
      const ctrlY = lerp(hand.y, curY, 0.5) - 12 * (1 - easedP);

      // White outer glow for comic web contrast over text
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.88 * fadeP})`;
      ctx.lineWidth = shot.isSpecial ? 3.8 : 2.6;
      ctx.beginPath();
      ctx.moveTo(hand.x, hand.y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, curX, curY);
      ctx.stroke();

      // Crisp dark comic ink web strand
      ctx.strokeStyle = shot.isSpecial
        ? `rgba(111, 74, 48, ${0.92 * fadeP})`
        : `rgba(28, 25, 22, ${0.76 * fadeP})`;
      ctx.lineWidth = shot.isSpecial ? 1.8 : 1.25;
      ctx.beginPath();
      ctx.moveTo(hand.x, hand.y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, curX, curY);
      ctx.stroke();

      // Small web-splat impact burst + radiating silk ticks on word hit
      if (travelP >= 0.8) {
        const splatAlpha = fadeP * 0.78;
        const r = (shot.isSpecial ? 7 : 4.5) * (1.2 - fadeP * 0.25);
        ctx.fillStyle = `rgba(255, 255, 255, ${splatAlpha})`;
        ctx.strokeStyle = `rgba(28, 25, 22, ${splatAlpha * 0.85})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(tx, ty, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // 4 tiny web anchor spokes
        for (let k = 0; k < 4; k++) {
          const ang = (k * Math.PI) / 2 + 0.4;
          ctx.beginPath();
          ctx.moveTo(tx + Math.cos(ang) * r, ty + Math.sin(ang) * r);
          ctx.lineTo(tx + Math.cos(ang) * (r + 5), ty + Math.sin(ang) * (r + 5));
          ctx.stroke();
        }
      }
    }

    // 3. Spider-Sense golden pulse behind head when special marks hit
    if (this.senseTimer > 0) {
      const head = this.getSpritePoint(HEAD_NX, HEAD_NY, offsetX, offsetY);
      const pulse = Math.sin((this.senseTimer / 0.85) * Math.PI);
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
