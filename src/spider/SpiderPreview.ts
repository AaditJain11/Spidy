import { SpiderHero } from './SpiderHero.ts';

interface BarLine {
  x: number;
  y: number;
  w: number;
}

export class SpiderPreviewRunner {
  private hero: SpiderHero | null = null;
  private phase = 0;
  private shotTimer = 0;
  private lastW = 0;
  private lastH = 0;
  private bars: BarLine[] = [];

  private buildBars(w: number, h: number): void {
    this.bars = [];
    const marginLeft = 68;
    const marginRight = 14;
    const usableW = Math.max(40, w - marginLeft - marginRight);
    const widths = [0.92, 0.78, 0.96, 0.65, 0.84];
    const topY = 24;
    const stepY = (h - 44) / Math.max(1, widths.length - 1);
    for (let i = 0; i < widths.length; i++) {
      this.bars.push({
        x: marginLeft,
        y: Math.round(topY + i * stepY),
        w: Math.round(usableW * widths[i]),
      });
    }
  }

  frame(canvas: HTMLCanvasElement, dt: number, speedSetting: number): void {
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight || 120;
    if (cssW <= 0 || cssH <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    if (Math.abs(cssW - this.lastW) > 1 || Math.abs(cssH - this.lastH) > 1) {
      this.lastW = cssW;
      this.lastH = cssH;
      this.buildBars(cssW, cssH);
      this.hero = new SpiderHero(34, cssH * 0.5, 11, 56);
    }

    const hero = this.hero;
    if (!hero) return;

    this.phase += dt * (0.9 + speedSetting * 1.2);
    const barIdx = Math.floor((this.phase * 0.45) % Math.max(1, this.bars.length));
    const activeBar = this.bars[barIdx] ?? { x: 72, y: cssH * 0.5, w: 90 };
    const lineProg = (this.phase * 0.45) % 1;

    const target = {
      x: activeBar.x + activeBar.w * lineProg,
      y: activeBar.y + 3,
    };

    const hangX = 32 + lineProg * 8;
    const hangY = Math.max(12, Math.min(cssH - 64, activeBar.y - 24));
    hero.update(dt, target, 0.25 + speedSetting * 0.5, hangX, hangY);

    this.shotTimer -= dt;
    if (this.shotTimer <= 0 && this.bars.length > 0) {
      this.shotTimer = Math.max(0.18, 0.58 - speedSetting * 0.32);
      hero.shootWeb(target.x, target.y, 75, false);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Faint grey text bars on the right side
    ctx.fillStyle = '#ece9e2';
    for (const bar of this.bars) {
      ctx.beginPath();
      ctx.roundRect(bar.x, bar.y, bar.w, 6, 2);
      ctx.fill();
    }

    hero.draw(ctx, 0, 0, 0);
    ctx.restore();
  }
}
