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
    const marginX = 16;
    const usableW = Math.max(40, w - marginX * 2);
    const widths = [0.88, 0.72, 0.94, 0.62];
    const topY = 66;
    const stepY = (h - 76) / Math.max(1, widths.length - 1);
    for (let i = 0; i < widths.length; i++) {
      this.bars.push({
        x: marginX,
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
      this.hero = new SpiderHero(cssW * 0.5, cssH * 0.72, 11, 58);
    }

    const hero = this.hero;
    if (!hero) return;

    const cx = cssW * 0.5;
    const rx = Math.max(24, cssW * 0.28);
    this.phase += dt * (1.1 + speedSetting * 1.1);
    const target = {
      x: cx + rx * Math.sin(this.phase),
      y: cssH * 0.75 + 12 * Math.sin(this.phase * 2),
    };

    hero.update(dt, target, 0.4 + speedSetting * 0.4, 8);

    this.shotTimer -= dt;
    if (this.shotTimer <= 0 && this.bars.length > 0) {
      this.shotTimer = 0.45 - speedSetting * 0.2;
      const bar = this.bars[Math.floor((Math.sin(this.phase * 3.7) * 0.5 + 0.5) * this.bars.length) % this.bars.length];
      const tx = bar.x + bar.w * (0.2 + 0.6 * (Math.cos(this.phase * 2.1) * 0.5 + 0.5));
      hero.shootWeb(tx, bar.y + 3, 70, false);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Faint grey text bars in lower half below hanging Spider-Man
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
