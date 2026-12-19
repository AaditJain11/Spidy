import { Spider } from './Spider.ts';

interface BarLine {
  x: number;
  y: number;
  w: number;
}

export class SpiderPreviewRunner {
  private spider: Spider | null = null;
  private phase = 0;
  private pauseTimer = 0;
  private nextPausePhase = Math.PI;
  private lastW = 0;
  private lastH = 0;
  private bars: BarLine[] = [];

  private buildBars(w: number, h: number): void {
    this.bars = [];
    const marginX = 16;
    const usableW = Math.max(40, w - marginX * 2);
    const widths = [0.92, 0.85, 0.96, 0.68, 0.88, 0.74];
    const topY = 18;
    const stepY = (h - 32) / (widths.length - 1);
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
      if (!this.spider) {
        this.spider = new Spider(cssW * 0.5, cssH * 0.55, 11, 0x123456);
      } else {
        this.spider.teleport(cssW * 0.5, cssH * 0.55);
      }
    }

    const spider = this.spider;
    if (!spider) return;

    const cx = cssW * 0.5;
    const cy = cssH * 0.54;
    const rx = Math.max(30, cssW * 0.32);
    const ry = Math.max(16, cssH * 0.23);

    let target: { x: number; y: number } | null = null;
    if (this.pauseTimer > 0) {
      this.pauseTimer -= dt;
      target = null;
    } else {
      const omega = 0.75 + speedSetting * 0.85;
      this.phase += dt * omega;
      if (this.phase >= this.nextPausePhase) {
        this.pauseTimer = 0.65;
        this.nextPausePhase += Math.PI;
      }
      target = {
        x: cx + rx * Math.sin(this.phase),
        y: cy + ry * Math.sin(2 * this.phase),
      };
    }

    spider.update(dt, target, 0.35 + speedSetting * 0.4);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Faint grey text bars
    ctx.fillStyle = '#ece9e2';
    for (const bar of this.bars) {
      ctx.beginPath();
      ctx.roundRect(bar.x, bar.y, bar.w, 6, 2);
      ctx.fill();
    }

    // Draw the real spider (top of preview canvas is silkTopY = 0)
    spider.draw(ctx, 0, 0, 0);
    ctx.restore();
  }
}
