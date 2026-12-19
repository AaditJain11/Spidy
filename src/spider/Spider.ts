export interface Vec2 {
  x: number;
  y: number;
}

interface LegSpec {
  side: -1 | 1; // -1 = left, +1 = right
  group: 0 | 1;
  hipFwd: number; // in L
  hipSide: number; // in L (unsigned magnitude)
  restFwd: number; // in R
  restSide: number; // in R (unsigned magnitude)
  poleDeg: number; // degrees from forward toward outward side
}

// Left 1..4, Right 1..4
// Tetrapod groups: Group 0 = L1 L3 R2 R4, Group 1 = L2 L4 R1 R3
const LEG_SPECS: LegSpec[] = [
  // Left
  { side: -1, group: 0, hipFwd: 0.12, hipSide: 0.13, restFwd: 0.6, restSide: 0.72, poleDeg: 18 },
  { side: -1, group: 1, hipFwd: 0.05, hipSide: 0.17, restFwd: 0.2, restSide: 0.98, poleDeg: 58 },
  { side: -1, group: 0, hipFwd: -0.03, hipSide: 0.17, restFwd: -0.2, restSide: 0.98, poleDeg: 124 },
  { side: -1, group: 1, hipFwd: -0.1, hipSide: 0.13, restFwd: -0.56, restSide: 0.76, poleDeg: 166 },
  // Right
  { side: 1, group: 1, hipFwd: 0.12, hipSide: 0.13, restFwd: 0.6, restSide: 0.72, poleDeg: 18 },
  { side: 1, group: 0, hipFwd: 0.05, hipSide: 0.17, restFwd: 0.2, restSide: 0.98, poleDeg: 58 },
  { side: 1, group: 1, hipFwd: -0.03, hipSide: 0.17, restFwd: -0.2, restSide: 0.98, poleDeg: 124 },
  { side: 1, group: 0, hipFwd: -0.1, hipSide: 0.13, restFwd: -0.56, restSide: 0.76, poleDeg: 166 },
];

interface LegState {
  spec: LegSpec;
  footX: number;
  footY: number;
  kneeX: number;
  kneeY: number;
  hipX: number;
  hipY: number;
  stepping: boolean;
  stepT: number;
  stepDur: number;
  startX: number;
  startY: number;
  jitterX: number;
  jitterY: number;
  lift: number; // 0..1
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

export class Spider {
  x: number;
  y: number;
  vx = 0;
  vy = 0;
  angle = -Math.PI / 2; // Facing up the page
  smoothTargetX: number;
  smoothTargetY: number;
  silkTopX: number;

  private lh: number;
  private L: number;
  private R: number;
  private thigh: number;
  private shin: number;
  private fullLen: number;

  private legs: LegState[] = [];
  private activeGroup: 0 | 1 | null = null;
  private lastGroup: 0 | 1 = 1;
  private idleTime = 0;
  private wasPaused = false;
  private rng: () => number;

  // Motion tracking for marking threshold
  maxSpeedSeen = 0;

  constructor(startX: number, startY: number, lineHeight: number, seed = 0x51a9d3) {
    this.x = startX;
    this.y = startY;
    this.smoothTargetX = startX;
    this.smoothTargetY = startY;
    this.silkTopX = startX;
    this.rng = mulberry32(seed);

    this.lh = lineHeight;
    this.L = lineHeight * 0.85;
    this.R = 3.5 * this.L;
    this.thigh = 0.7 * this.R;
    this.shin = 0.66 * this.R;
    this.fullLen = this.thigh + this.shin;

    this.initLegs();
  }

  private initLegs(): void {
    const fwdX = Math.cos(this.angle);
    const fwdY = Math.sin(this.angle);
    const rightX = -fwdY;
    const rightY = fwdX;

    this.legs = LEG_SPECS.map((spec) => {
      const hipX = this.x + (spec.hipFwd * fwdX + spec.hipSide * spec.side * rightX) * this.L;
      const hipY = this.y + (spec.hipFwd * fwdY + spec.hipSide * spec.side * rightY) * this.L;
      const footX = this.x + (spec.restFwd * fwdX + spec.restSide * spec.side * rightX) * this.R;
      const footY = this.y + (spec.restFwd * fwdY + spec.restSide * spec.side * rightY) * this.R;
      const leg: LegState = {
        spec,
        footX,
        footY,
        kneeX: hipX,
        kneeY: hipY,
        hipX,
        hipY,
        stepping: false,
        stepT: 0,
        stepDur: 0.1,
        startX: footX,
        startY: footY,
        jitterX: 0,
        jitterY: 0,
        lift: 0,
      };
      this.solveLegIK(leg, fwdX, fwdY, rightX, rightY);
      return leg;
    });
  }

  setLineHeight(lineHeight: number): void {
    if (Math.abs(lineHeight - this.lh) < 0.05) return;
    this.lh = lineHeight;
    this.L = lineHeight * 0.85;
    this.R = 3.5 * this.L;
    this.thigh = 0.7 * this.R;
    this.shin = 0.66 * this.R;
    this.fullLen = this.thigh + this.shin;
  }

  getLineHeight(): number {
    return this.lh;
  }

  teleport(x: number, y: number): void {
    const dx = x - this.x;
    const dy = y - this.y;
    this.x = x;
    this.y = y;
    this.smoothTargetX = x;
    this.smoothTargetY = y;
    this.silkTopX += dx;
    for (const leg of this.legs) {
      leg.footX += dx;
      leg.footY += dy;
      leg.startX += dx;
      leg.startY += dy;
    }
    this.updateAllIK();
  }

  update(dt: number, target: Vec2 | null, speedSetting: number): void {
    const s = clamp(speedSetting, 0, 1);

    // Body motion
    if (target) {
      if (this.wasPaused) {
        this.smoothTargetX = this.x;
        this.smoothTargetY = this.y;
        this.wasPaused = false;
      }

      const tau = lerp(0.12, 0.035, s);
      const alpha = 1 - Math.exp(-dt / tau);
      this.smoothTargetX += (target.x - this.smoothTargetX) * alpha;
      this.smoothTargetY += (target.y - this.smoothTargetY) * alpha;

      const omega = lerp(3.2, 11, s);
      const omegaSq = omega * omega;
      const damp = 2 * omega;
      const maxSpeed = lerp(380, 1300, s);

      const substeps = Math.max(1, Math.ceil(dt * 120));
      const subDt = dt / substeps;

      for (let i = 0; i < substeps; i++) {
        const ax = omegaSq * (this.smoothTargetX - this.x) - damp * this.vx;
        const ay = omegaSq * (this.smoothTargetY - this.y) - damp * this.vy;
        this.vx += ax * subDt;
        this.vy += ay * subDt;

        const spd = Math.hypot(this.vx, this.vy);
        if (spd > maxSpeed) {
          const scale = maxSpeed / spd;
          this.vx *= scale;
          this.vy *= scale;
        }

        this.x += this.vx * subDt;
        this.y += this.vy * subDt;
      }

      const distToTarget = Math.hypot(this.smoothTargetX - this.x, this.smoothTargetY - this.y);
      const curSpd = Math.hypot(this.vx, this.vy);
      if (distToTarget < 0.75 && curSpd < 6) {
        this.vx = 0;
        this.vy = 0;
      }
    } else {
      this.wasPaused = true;
      const decay = Math.exp(-9 * dt);
      this.vx *= decay;
      this.vy *= decay;
      if (Math.hypot(this.vx, this.vy) < 4) {
        this.vx = 0;
        this.vy = 0;
      }
      this.x += this.vx * dt;
      this.y += this.vy * dt;
    }

    const curSpeed = Math.hypot(this.vx, this.vy);
    if (curSpeed > this.maxSpeedSeen) {
      this.maxSpeedSeen = curSpeed;
    }

    if (curSpeed > 6) {
      this.idleTime = 0;
    } else {
      this.idleTime += dt;
    }

    // Heading rotation
    if (curSpeed > 25) {
      const targetAngle = Math.atan2(this.vy, this.vx);
      const diff = Math.atan2(
        Math.sin(targetAngle - this.angle),
        Math.cos(targetAngle - this.angle),
      );
      const rate = lerp(5, 13, clamp(curSpeed / 420, 0, 1));
      this.angle += diff * (1 - Math.exp(-rate * dt));
    }

    // Silk top anchor lag (0.3s)
    this.silkTopX += (this.x - this.silkTopX) * (1 - Math.exp(-dt / 0.3));

    // Update legs & gait
    this.updateGait(dt, curSpeed);
    this.updateAllIK();
  }

  private computeStepDuration(curSpeed: number): number {
    const base = lerp(0.17, 0.062, Math.pow(clamp(curSpeed / 800, 0, 1), 0.7));
    return base * lerp(0.9, 1.1, this.rng());
  }

  private computeStepTarget(
    leg: LegState,
    hipX: number,
    hipY: number,
    fwdX: number,
    fwdY: number,
    rightX: number,
    rightY: number,
    dur: number,
    jitterX: number,
    jitterY: number,
  ): Vec2 {
    const restX =
      this.x + (leg.spec.restFwd * fwdX + leg.spec.restSide * leg.spec.side * rightX) * this.R;
    const restY =
      this.y + (leg.spec.restFwd * fwdY + leg.spec.restSide * leg.spec.side * rightY) * this.R;

    const leadTime = dur * 0.6 + 0.05;
    let leadX = this.vx * leadTime;
    let leadY = this.vy * leadTime;
    const leadLen = Math.hypot(leadX, leadY);
    const maxLead = 0.45 * this.R;
    if (leadLen > maxLead && leadLen > 0) {
      const sc = maxLead / leadLen;
      leadX *= sc;
      leadY *= sc;
    }

    let tx = restX + leadX + jitterX;
    let ty = restY + leadY + jitterY;

    const dx = tx - hipX;
    const dy = ty - hipY;
    const dist = Math.hypot(dx, dy);
    const maxClamp = 0.9 * this.fullLen;
    if (dist > maxClamp && dist > 0) {
      const sc = maxClamp / dist;
      tx = hipX + dx * sc;
      ty = hipY + dy * sc;
    }

    return { x: tx, y: ty };
  }

  private startLegStep(leg: LegState, curSpeed: number): void {
    leg.stepping = true;
    leg.stepT = 0;
    leg.stepDur = this.computeStepDuration(curSpeed);
    leg.startX = leg.footX;
    leg.startY = leg.footY;
    const jAng = this.rng() * Math.PI * 2;
    const jMag = this.rng() * 0.05 * this.R;
    leg.jitterX = Math.cos(jAng) * jMag;
    leg.jitterY = Math.sin(jAng) * jMag;
    leg.lift = 0;
  }

  private updateGait(dt: number, curSpeed: number): void {
    const fwdX = Math.cos(this.angle);
    const fwdY = Math.sin(this.angle);
    const rightX = -fwdY;
    const rightY = fwdX;

    // Update hips
    for (const leg of this.legs) {
      leg.hipX =
        this.x + (leg.spec.hipFwd * fwdX + leg.spec.hipSide * leg.spec.side * rightX) * this.L;
      leg.hipY =
        this.y + (leg.spec.hipFwd * fwdY + leg.spec.hipSide * leg.spec.side * rightY) * this.L;
    }

    // Emergency step check on all planted legs
    for (const leg of this.legs) {
      if (!leg.stepping) {
        const dist = Math.hypot(leg.footX - leg.hipX, leg.footY - leg.hipY);
        if (dist > 0.985 * this.fullLen) {
          this.startLegStep(leg, curSpeed);
        }
      }
    }

    // Advance currently stepping legs
    let anyGroupLegStepping = false;
    for (const leg of this.legs) {
      if (!leg.stepping) continue;
      leg.stepT += dt / leg.stepDur;
      if (leg.stepT >= 1) {
        const target = this.computeStepTarget(
          leg,
          leg.hipX,
          leg.hipY,
          fwdX,
          fwdY,
          rightX,
          rightY,
          leg.stepDur,
          leg.jitterX,
          leg.jitterY,
        );
        leg.footX = target.x;
        leg.footY = target.y;
        leg.stepping = false;
        leg.stepT = 0;
        leg.lift = 0;
      } else {
        if (this.activeGroup !== null && leg.spec.group === this.activeGroup) {
          anyGroupLegStepping = true;
        }
        const t = leg.stepT;
        const ease = t * t * (3 - 2 * t);
        const target = this.computeStepTarget(
          leg,
          leg.hipX,
          leg.hipY,
          fwdX,
          fwdY,
          rightX,
          rightY,
          leg.stepDur,
          leg.jitterX,
          leg.jitterY,
        );
        const baseX = lerp(leg.startX, target.x, ease);
        const baseY = lerp(leg.startY, target.y, ease);

        const sinT = Math.sin(Math.PI * t);
        leg.lift = sinT;

        const outDx = baseX - leg.hipX;
        const outDy = baseY - leg.hipY;
        const outLen = Math.hypot(outDx, outDy) || 1;
        const arc = sinT * 0.09 * this.R;
        const liftUp = sinT * 0.05 * this.R;

        leg.footX = baseX + (outDx / outLen) * arc;
        leg.footY = baseY + (outDy / outLen) * arc - liftUp;
      }
    }

    if (this.activeGroup !== null && !anyGroupLegStepping) {
      this.lastGroup = this.activeGroup;
      this.activeGroup = null;
    }

    if (this.activeGroup === null) {
      const threshold =
        this.idleTime > 0 && this.idleTime <= 0.9 ? 0.1 * this.R : 0.3 * this.R;

      const avgDur = this.computeStepDuration(curSpeed);
      const needs: [number, number] = [0, 0];
      const legDists: number[] = new Array(this.legs.length).fill(0);

      for (let i = 0; i < this.legs.length; i++) {
        const leg = this.legs[i];
        if (leg.stepping) continue;
        const ideal = this.computeStepTarget(
          leg,
          leg.hipX,
          leg.hipY,
          fwdX,
          fwdY,
          rightX,
          rightY,
          avgDur,
          0,
          0,
        );
        const dist = Math.hypot(ideal.x - leg.footX, ideal.y - leg.footY);
        legDists[i] = dist;
        const need = dist / threshold;
        if (need > needs[leg.spec.group]) {
          needs[leg.spec.group] = need;
        }
      }

      const otherGroup: 0 | 1 = this.lastGroup === 0 ? 1 : 0;
      let startGroup: 0 | 1 | null = null;
      if (needs[otherGroup] >= 1) {
        startGroup = otherGroup;
      } else if (needs[this.lastGroup] >= 1.15) {
        startGroup = this.lastGroup;
      }

      if (startGroup !== null) {
        let startedAny = false;
        for (let i = 0; i < this.legs.length; i++) {
          const leg = this.legs[i];
          if (leg.spec.group !== startGroup || leg.stepping) continue;
          if (legDists[i] < 0.3 * threshold) continue;
          this.startLegStep(leg, curSpeed);
          startedAny = true;
        }
        if (startedAny) {
          this.activeGroup = startGroup;
        }
      }
    }
  }

  private solveLegIK(
    leg: LegState,
    fwdX: number,
    fwdY: number,
    rightX: number,
    rightY: number,
  ): void {
    const dx = leg.footX - leg.hipX;
    const dy = leg.footY - leg.hipY;
    const rawDist = Math.hypot(dx, dy);
    const minD = Math.abs(this.thigh - this.shin) + 1e-3;
    const maxD = this.fullLen - 1e-3;
    const d = clamp(rawDist, minD, maxD);

    const cosA = clamp(
      (this.thigh * this.thigh + d * d - this.shin * this.shin) / (2 * this.thigh * d),
      -1,
      1,
    );
    const A = Math.acos(cosA);
    const base = Math.atan2(dy, dx);

    const a1 = base + A;
    const a2 = base - A;
    const k1x = leg.hipX + Math.cos(a1) * this.thigh;
    const k1y = leg.hipY + Math.sin(a1) * this.thigh;
    const k2x = leg.hipX + Math.cos(a2) * this.thigh;
    const k2y = leg.hipY + Math.sin(a2) * this.thigh;

    const poleRad = (leg.spec.poleDeg * Math.PI) / 180;
    const cosP = Math.cos(poleRad);
    const sinP = Math.sin(poleRad);
    const poleX = cosP * fwdX + sinP * leg.spec.side * rightX;
    const poleY = cosP * fwdY + sinP * leg.spec.side * rightY;

    const dot1 = (k1x - leg.hipX) * poleX + (k1y - leg.hipY) * poleY;
    const dot2 = (k2x - leg.hipX) * poleX + (k2y - leg.hipY) * poleY;

    if (dot1 >= dot2) {
      leg.kneeX = k1x;
      leg.kneeY = k1y;
    } else {
      leg.kneeX = k2x;
      leg.kneeY = k2y;
    }
  }

  private updateAllIK(): void {
    const fwdX = Math.cos(this.angle);
    const fwdY = Math.sin(this.angle);
    const rightX = -fwdY;
    const rightY = fwdX;
    for (const leg of this.legs) {
      this.solveLegIK(leg, fwdX, fwdY, rightX, rightY);
    }
  }

  /**
   * Draws the spider on the given 2D canvas context.
   * `scrollTop` is the vertical scroll offset of the page relative to the canvas top edge;
   * `silkTopY` is the Y coordinate of the top edge of the viewport in page coordinates (= scrollTop).
   */
  draw(ctx: CanvasRenderingContext2D, offsetX: number, offsetY: number, silkTopYPage: number): void {
    const L = this.L;
    const fwdX = Math.cos(this.angle);
    const fwdY = Math.sin(this.angle);
    const rightX = -fwdY;
    const rightY = fwdX;

    const toScreenX = (wx: number) => wx - offsetX;
    const toScreenY = (wy: number) => wy - offsetY;

    const bodyX = toScreenX(this.x);
    const bodyY = toScreenY(this.y);
    const abdWx = this.x - 0.86 * L * fwdX;
    const abdWy = this.y - 0.86 * L * fwdY;
    const abdX = toScreenX(abdWx);
    const abdY = toScreenY(abdWy);

    // 1. Silk thread from top edge of viewport down to the abdomen
    const topX = toScreenX(this.silkTopX);
    const topY = toScreenY(silkTopYPage);
    ctx.save();
    ctx.strokeStyle = 'rgba(24, 22, 20, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(topX, topY);
    const ctrlX = lerp(topX, abdX, 0.35);
    const ctrlY = lerp(topY, abdY, 0.5);
    ctx.quadraticCurveTo(ctrlX, ctrlY, abdX, abdY);
    ctx.stroke();

    // 2. Web lines: body center to each knee, and neighboring knees on each side
    ctx.strokeStyle = 'rgba(32, 178, 170, 0.36)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const leg of this.legs) {
      ctx.moveTo(bodyX, bodyY);
      ctx.lineTo(toScreenX(leg.kneeX), toScreenY(leg.kneeY));
    }
    // Left knees 0..3, Right knees 4..7
    for (let i = 0; i < 3; i++) {
      ctx.moveTo(toScreenX(this.legs[i].kneeX), toScreenY(this.legs[i].kneeY));
      ctx.lineTo(toScreenX(this.legs[i + 1].kneeX), toScreenY(this.legs[i + 1].kneeY));
      ctx.moveTo(toScreenX(this.legs[i + 4].kneeX), toScreenY(this.legs[i + 4].kneeY));
      ctx.lineTo(toScreenX(this.legs[i + 5].kneeX), toScreenY(this.legs[i + 5].kneeY));
    }
    ctx.stroke();

    // 3. Legs
    ctx.strokeStyle = '#5b5b5b';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const leg of this.legs) {
      ctx.moveTo(toScreenX(leg.hipX), toScreenY(leg.hipY));
      ctx.lineTo(toScreenX(leg.kneeX), toScreenY(leg.kneeY));
      ctx.lineTo(toScreenX(leg.footX), toScreenY(leg.footY));
    }
    ctx.stroke();

    // 4. Joint dots
    ctx.fillStyle = '#606060';
    for (const leg of this.legs) {
      ctx.beginPath();
      ctx.arc(toScreenX(leg.kneeX), toScreenY(leg.kneeY), 2, 0, Math.PI * 2);
      ctx.fill();

      const footR = 2 + 0.6 * leg.lift;
      ctx.beginPath();
      ctx.arc(toScreenX(leg.footX), toScreenY(leg.footY), footR, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. Pedipalps
    ctx.strokeStyle = '#1c1c1c';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const side of [-1, 1] as const) {
      const p1x = bodyX + (0.4 * fwdX + 0.08 * side * rightX) * L;
      const p1y = bodyY + (0.4 * fwdY + 0.08 * side * rightY) * L;
      const p2x = bodyX + (0.56 * fwdX + 0.15 * side * rightX) * L;
      const p2y = bodyY + (0.56 * fwdY + 0.15 * side * rightY) * L;
      const p3x = bodyX + (0.68 * fwdX + 0.12 * side * rightX) * L;
      const p3y = bodyY + (0.68 * fwdY + 0.12 * side * rightY) * L;
      ctx.beginPath();
      ctx.moveTo(p1x, p1y);
      ctx.lineTo(p2x, p2y);
      ctx.lineTo(p3x, p3y);
      ctx.stroke();
    }

    // 6. Abdomen
    ctx.save();
    ctx.translate(abdX, abdY);
    ctx.rotate(this.angle);
    const abdRx = 0.95 * L;
    const abdRy = 0.4 * L;
    const abdGrad = ctx.createLinearGradient(0, -abdRy, 0, abdRy);
    abdGrad.addColorStop(0, '#2a2a2c');
    abdGrad.addColorStop(0.5, '#0e0e0f');
    abdGrad.addColorStop(1, '#050505');
    ctx.fillStyle = abdGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, abdRx, abdRy, 0, 0, Math.PI * 2);
    ctx.fill();

    // 8. Glossy highlight clipped to the abdomen, fixed toward screen top-left
    ctx.clip();
    ctx.rotate(-this.angle); // unrotate so highlight stays fixed toward top-left of screen
    const hlX = -0.22 * L;
    const hlY = -0.18 * L;
    const hlR = 0.85 * L;
    const hlGrad = ctx.createRadialGradient(hlX, hlY, 0, hlX, hlY, hlR);
    hlGrad.addColorStop(0, 'rgba(255, 255, 255, 0.42)');
    hlGrad.addColorStop(0.35, 'rgba(255, 255, 255, 0.12)');
    hlGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = hlGrad;
    ctx.fillRect(-L * 1.5, -L * 1.5, L * 3, L * 3);
    ctx.restore();

    // 7. Head (cephalothorax)
    const headX = bodyX + 0.16 * L * fwdX;
    const headY = bodyY + 0.16 * L * fwdY;
    ctx.save();
    ctx.translate(headX, headY);
    ctx.rotate(this.angle);
    ctx.fillStyle = '#141415';
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.3 * L, 0.26 * L, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }
}
