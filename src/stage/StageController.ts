import { MarksEngine } from '../marks/MarksEngine.ts';
import type { Vec2 } from '../spider/Spider.ts';
import { SpiderHero } from '../spider/SpiderHero.ts';
import { AutoCrawler } from './AutoCrawler.ts';

export interface StageOptions {
  viewportEl: HTMLElement;
  sheetEl: HTMLElement;
  articleEl: HTMLElement;
  canvasEl: HTMLCanvasElement;
  fpsEl: HTMLElement | null;
  paperId: string;
  paperTitle: string;
  initialSpeed: number;
  initialDensity: number;
  onAutoCrawlStop?: () => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class StageController {
  private viewportEl: HTMLElement;
  private sheetEl: HTMLElement;
  private articleEl: HTMLElement;
  private canvasEl: HTMLCanvasElement;
  private fpsEl: HTMLElement | null;
  private onAutoCrawlStop?: () => void;

  private spider: SpiderHero;
  private marks: MarksEngine;
  private crawler: AutoCrawler;
  private speed: number;
  private density: number;
  private paused = false;
  private hideSpider = false;
  private timescale = 1;

  // Cached layout metrics (updated ONLY on resize / fonts / panel toggle)
  private vpLeft = 0;
  private vpTop = 0;
  private vpWidth = 800;
  private vpHeight = 600;
  private sheetWidth = 720;
  private sheetHeight = 0;
  private sheetOffsetX = 0;
  private sheetOffsetY = 40;
  private articleOffsetX = 84;
  private lineHeight = 29;
  private scrollTop = 0;
  private scrollFloat = 0;
  private maxScrollTop = 0;
  private lastMeasuredKey = '';

  // Scrolling state
  private wheelYieldUntil = 0;
  private cameraScrollVel = 0;

  // Pointer state
  private hasMousePos = false;
  private mouseClientX = 0;
  private mouseClientY = 0;
  private mouseOverPaper = false;
  private autoAnchorX = 0;
  private autoAnchorY = 0;

  // Loop
  private rafId = 0;
  private lastTime = 0;
  private destroyed = false;
  private resizeObs: ResizeObserver;

  // FPS HUD tracking
  private fpsFrames = 0;
  private fpsAccum = 0;

  constructor(opts: StageOptions) {
    this.viewportEl = opts.viewportEl;
    this.sheetEl = opts.sheetEl;
    this.articleEl = opts.articleEl;
    this.canvasEl = opts.canvasEl;
    this.fpsEl = opts.fpsEl;
    this.onAutoCrawlStop = opts.onAutoCrawlStop;
    this.speed = opts.initialSpeed;
    this.density = opts.initialDensity;

    const params = new URLSearchParams(window.location.search);
    const ts = parseFloat(params.get('timescale') ?? '');
    if (Number.isFinite(ts) && ts > 0 && ts <= 2) {
      this.timescale = ts;
    }

    this.measureLayout();
    this.scrollTop = this.viewportEl.scrollTop;
    this.scrollFloat = this.scrollTop;

    const spawnX = this.sheetWidth * 0.5;
    const spawnY = Math.max(40, this.vpHeight * 0.25 - this.sheetOffsetY);
    this.spider = new SpiderHero(spawnX, spawnY, this.lineHeight);
    this.spider.setViewportWidth(this.vpWidth);
    const isNarrow = this.vpWidth < 640;
    const initHeroX = isNarrow
      ? -this.sheetOffsetX + this.spider.getWidth() * 0.44
      : Math.max(
          -this.sheetOffsetX + this.spider.getWidth() * 0.56,
          this.articleOffsetX - this.spider.getWidth() * 0.34,
        );
    this.spider.heroX = initHeroX;
    this.spider.silkTopX = initHeroX;
    this.spider.heroY = 28 - this.sheetOffsetY;
    this.crawler = new AutoCrawler(this.sheetEl, this.articleEl, this.lineHeight);
    this.marks = new MarksEngine(
      opts.paperId,
      opts.paperTitle,
      this.sheetEl,
      this.articleEl,
      (_paraId, deltaY) => {
        this.crawler.onReflow(deltaY);
      },
      (x, y, delayMs, isSpecial) => {
        this.spider.shootWeb(x, y, delayMs, isSpecial);
      },
    );

    this.resizeObs = new ResizeObserver(() => {
      this.handleLayoutMaybeChanged(false);
    });
    this.resizeObs.observe(this.viewportEl);
    this.resizeObs.observe(this.sheetEl);

    if (document.fonts && document.fonts.ready) {
      void document.fonts.ready.then(() => {
        if (!this.destroyed) {
          this.handleLayoutMaybeChanged(true);
        }
      });
    }

    this.viewportEl.addEventListener('scroll', this.onScroll, { passive: true });
    this.viewportEl.addEventListener('wheel', this.onWheel, { passive: true });
    this.viewportEl.addEventListener('mousemove', this.onMouseMove);
    this.viewportEl.addEventListener('pointerdown', this.onPointerDown, { passive: true });
    this.viewportEl.addEventListener('mouseleave', this.onMouseLeave);

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  setFpsElement(el: HTMLElement | null): void {
    this.fpsEl = el;
  }

  setSpeed(speed: number): void {
    this.speed = speed;
  }

  setDensity(density: number): void {
    this.density = density;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  setHideSpider(hidden: boolean): void {
    this.hideSpider = hidden;
    if (hidden) {
      this.marks.cancelPending();
      this.spider.clearShots();
      if (this.crawler.isActive()) {
        this.crawler.stop();
        this.cameraScrollVel = 0;
        this.onAutoCrawlStop?.();
      }
    }
  }

  notifyLayoutChange(): void {
    this.handleLayoutMaybeChanged(true);
  }

  private handleLayoutMaybeChanged(forceWords: boolean): void {
    const prevKey = this.lastMeasuredKey;
    this.measureLayout();
    const nextKey = `${Math.round(this.sheetWidth)}:${Math.round(this.sheetHeight)}:${this.lineHeight.toFixed(2)}`;
    if (forceWords || nextKey !== prevKey) {
      this.lastMeasuredKey = nextKey;
      this.marks.measureAll();
      this.crawler.onLayoutChanged(this.lineHeight);
    }
  }

  clearMarks(): void {
    this.spider.clearShots();
    this.marks.clear(
      this.spider.aimX,
      this.spider.aimY,
      this.scrollTop - this.sheetOffsetY,
    );
  }

  setAutoCrawl(enabled: boolean): void {
    if (enabled) {
      if (!this.crawler.isActive()) {
        this.autoAnchorX = this.mouseClientX;
        this.autoAnchorY = this.mouseClientY;
        this.cameraScrollVel = 0;
        this.crawler.start(this.spider.aimX, this.spider.aimY, -Math.PI / 2, this.lineHeight);
      }
    } else if (this.crawler.isActive()) {
      this.crawler.stop();
      this.cameraScrollVel = 0;
    }
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObs.disconnect();
    this.marks.destroy();
    this.viewportEl.removeEventListener('scroll', this.onScroll);
    this.viewportEl.removeEventListener('wheel', this.onWheel);
    this.viewportEl.removeEventListener('mousemove', this.onMouseMove);
    this.viewportEl.removeEventListener('pointerdown', this.onPointerDown);
    this.viewportEl.removeEventListener('mouseleave', this.onMouseLeave);
  }

  private measureLayout(): void {
    const vpRect = this.viewportEl.getBoundingClientRect();
    const sheetRect = this.sheetEl.getBoundingClientRect();
    const articleRect = this.articleEl.getBoundingClientRect();
    const scrollTopNow = this.viewportEl.scrollTop;

    this.vpLeft = vpRect.left;
    this.vpTop = vpRect.top;
    this.vpWidth = vpRect.width;
    this.vpHeight = vpRect.height;
    this.sheetWidth = sheetRect.width;
    this.sheetHeight = sheetRect.height;
    this.sheetOffsetX = sheetRect.left - vpRect.left;
    this.sheetOffsetY = sheetRect.top - vpRect.top + scrollTopNow;
    this.articleOffsetX = articleRect.left - sheetRect.left;
    this.scrollTop = scrollTopNow;
    this.scrollFloat = scrollTopNow;
    this.maxScrollTop = Math.max(0, this.viewportEl.scrollHeight - vpRect.height);

    const cs = window.getComputedStyle(this.articleEl);
    const lh = parseFloat(cs.lineHeight);
    if (Number.isFinite(lh) && lh > 8) {
      this.lineHeight = lh;
      if (this.spider) {
        this.spider.setLineHeight(lh);
      }
    }
    if (this.spider) {
      this.spider.setViewportWidth(this.vpWidth);
    }
    if (!this.lastMeasuredKey) {
      this.lastMeasuredKey = `${Math.round(this.sheetWidth)}:${Math.round(this.sheetHeight)}:${this.lineHeight.toFixed(2)}`;
    }

    const dpr = window.devicePixelRatio || 1;
    this.canvasEl.style.left = `${this.vpLeft}px`;
    this.canvasEl.style.top = `${this.vpTop}px`;
    this.canvasEl.style.width = `${this.vpWidth}px`;
    this.canvasEl.style.height = `${this.vpHeight}px`;

    const targetW = Math.round(this.vpWidth * dpr);
    const targetH = Math.round(this.vpHeight * dpr);
    if (this.canvasEl.width !== targetW || this.canvasEl.height !== targetH) {
      this.canvasEl.width = targetW;
      this.canvasEl.height = targetH;
    }
  }

  private onScroll = (): void => {
    const st = this.viewportEl.scrollTop;
    this.scrollTop = st;
    if (Math.abs(this.scrollFloat - st) > 1.5) {
      this.scrollFloat = st;
    }
  };

  private onWheel = (): void => {
    this.wheelYieldUntil = performance.now() + 450;
  };

  private onMouseMove = (e: MouseEvent): void => {
    const hadPos = this.hasMousePos;
    const prevX = this.mouseClientX;
    const prevY = this.mouseClientY;
    this.mouseClientX = e.clientX;
    this.mouseClientY = e.clientY;
    this.hasMousePos = true;
    this.mouseOverPaper = true;

    if (this.crawler.isActive()) {
      if (!hadPos) {
        this.autoAnchorX = e.clientX;
        this.autoAnchorY = e.clientY;
        return;
      }
      const movedFromAnchor = Math.hypot(
        e.clientX - this.autoAnchorX,
        e.clientY - this.autoAnchorY,
      );
      const movedSinceLast = Math.hypot(e.clientX - prevX, e.clientY - prevY);
      if (movedFromAnchor > 2 && movedSinceLast > 2) {
        this.crawler.stop();
        this.cameraScrollVel = 0;
        this.onAutoCrawlStop?.();
      } else {
        this.autoAnchorX = e.clientX;
        this.autoAnchorY = e.clientY;
      }
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') return;
    this.mouseClientX = e.clientX;
    this.mouseClientY = e.clientY;
    this.hasMousePos = true;
    this.mouseOverPaper = true;

    if (this.crawler.isActive()) {
      this.crawler.stop();
      this.cameraScrollVel = 0;
      this.onAutoCrawlStop?.();
    }
  };

  private onMouseLeave = (): void => {
    this.mouseOverPaper = false;
  };

  private getMouseTarget(): Vec2 | null {
    if (!this.hasMousePos || !this.mouseOverPaper) return null;
    const vx = clamp(this.mouseClientX - this.vpLeft, 6, Math.max(6, this.vpWidth - 6));
    const vy = clamp(this.mouseClientY - this.vpTop, 6, Math.max(6, this.vpHeight - 6));
    return {
      x: vx - this.sheetOffsetX,
      y: vy + this.scrollTop - this.sheetOffsetY,
    };
  }

  private applyScrollStep(velPxPerSec: number, dt: number): void {
    if (Math.abs(velPxPerSec) < 0.5) return;
    this.scrollFloat = clamp(this.scrollFloat + velPxPerSec * dt, 0, this.maxScrollTop);
    const dpr = window.devicePixelRatio || 1;
    const snapped = Math.round(this.scrollFloat * dpr) / dpr;
    if (Math.abs(snapped - this.scrollTop) >= 0.5 / dpr) {
      this.scrollTop = snapped;
      this.viewportEl.scrollTop = snapped;
    }
  }

  private updateScrolling(now: number, dt: number): void {
    if (now < this.wheelYieldUntil || this.paused) {
      this.cameraScrollVel *= Math.exp(-dt / 0.15);
      return;
    }

    const aimVpY = this.spider.aimY + this.sheetOffsetY - this.scrollTop;

    if (this.crawler.isActive()) {
      const deadLow = 0.35 * this.vpHeight;
      const deadHigh = 0.55 * this.vpHeight;
      let err = 0;
      if (aimVpY < deadLow) {
        err = aimVpY - deadLow;
      } else if (aimVpY > deadHigh) {
        err = aimVpY - deadHigh;
      }
      const desiredVel = clamp(err * 3.5, -420, 420);
      this.cameraScrollVel += (desiredVel - this.cameraScrollVel) * (1 - Math.exp(-dt / 0.25));
      this.cameraScrollVel = clamp(this.cameraScrollVel, -420, 420);
      this.applyScrollStep(this.cameraScrollVel, dt);
      return;
    }

    // Edge scrolling when following mouse
    if (!this.mouseOverPaper) return;
    const topZone = 0.15 * this.vpHeight;
    const bottomZone = 0.85 * this.vpHeight;

    if (aimVpY < topZone && this.spider.aimVy < -5) {
      const depth = clamp((topZone - aimVpY) / topZone, 0, 1);
      const scrollVel = -600 * Math.pow(depth, 1.5);
      this.applyScrollStep(scrollVel, dt);
    } else if (aimVpY > bottomZone && this.spider.aimVy > 5) {
      const depth = clamp((aimVpY - bottomZone) / topZone, 0, 1);
      const scrollVel = 600 * Math.pow(depth, 1.5);
      this.applyScrollStep(scrollVel, dt);
    }
  }

  private loop = (now: number): void => {
    if (this.destroyed) return;
    const rawDt = Math.min(0.05, Math.max(0.0001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    const dt = rawDt * this.timescale;

    // When hidden, Spidy performs no crawling, scrolling, or highlighting
    if (this.hideSpider) {
      const ctx = this.canvasEl.getContext('2d');
      if (ctx) {
        const dpr = window.devicePixelRatio || 1;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, this.vpWidth, this.vpHeight);
        ctx.restore();
      }
    } else {
      // 1. Input -> target
      let target: Vec2 | null = null;
      if (!this.paused) {
        if (this.crawler.isActive()) {
          target = this.crawler.update(dt, this.speed);
        } else {
          target = this.getMouseTarget();
        }
      }

      // 2. Visible-screen auto-highlighting (line-by-line paced by speed, on open and every scroll)
      const viewTopPageY = this.scrollTop - this.sheetOffsetY;
      const viewBottomPageY = viewTopPageY + this.vpHeight;
      let autoWebTarget: Vec2 | null = null;
      if (!this.paused) {
        autoWebTarget = this.marks.updateViewport(
          viewTopPageY,
          viewBottomPageY,
          this.lineHeight,
          this.density,
          dt,
          this.speed,
        );
      }

      // If no manual/AutoCrawl target, aim toward the word currently being webbed
      if (!target && autoWebTarget) {
        target = autoWebTarget;
      }

      // 3. Spider-Man glides down the left pane / margin close to the active lines
      const heroW = this.spider.getWidth();
      const heroH = this.spider.getHeight();
      const isNarrow = this.vpWidth < 640;
      const minLeftPageX = -this.sheetOffsetX + heroW * (isNarrow ? 0.44 : 0.56);
      const nearLinesX = isNarrow
        ? minLeftPageX
        : Math.max(minLeftPageX, this.articleOffsetX - heroW * 0.34);
      const wantHeroX = isNarrow
        ? nearLinesX
        : nearLinesX + clamp((this.spider.aimX - nearLinesX) * 0.14, 0, 44);

      const aimVpY = this.spider.aimY + this.sheetOffsetY - this.scrollTop;
      const hangOffset = isNarrow ? heroH * 0.85 : heroH * 0.56;
      const hangVpY = clamp(aimVpY - hangOffset, 12, Math.max(24, this.vpHeight - heroH - 12));
      const wantHeroY = hangVpY + this.scrollTop - this.sheetOffsetY;

      this.spider.update(dt, target, this.speed, wantHeroX, wantHeroY);

      // 4. Cursor-proximity marks (also shoots webs under cursor immediately)
      if (!this.paused) {
        this.marks.updateAt(
          this.spider.aimX,
          this.spider.aimY,
          this.lineHeight,
          this.spider.maxSpeedSeen,
          this.density,
        );
      }

      // 5. Scrolling
      this.updateScrolling(now, dt);

      // 6. Draw
      const ctx = this.canvasEl.getContext('2d');
      if (ctx) {
        const dpr = window.devicePixelRatio || 1;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, this.vpWidth, this.vpHeight);
        const drawOffsetX = -this.sheetOffsetX;
        const drawOffsetY = this.scrollTop - this.sheetOffsetY;
        const silkTopYPage = this.scrollTop - this.sheetOffsetY;
        this.spider.draw(ctx, drawOffsetX, drawOffsetY, silkTopYPage);
        ctx.restore();
      }
    }

    // FPS HUD
    if (this.fpsEl) {
      this.fpsFrames += 1;
      this.fpsAccum += rawDt;
      if (this.fpsAccum >= 0.25) {
        const fps = Math.round(this.fpsFrames / this.fpsAccum);
        const ms = ((this.fpsAccum / this.fpsFrames) * 1000).toFixed(1);
        this.fpsEl.textContent = `${fps} fps · ${ms} ms`;
        this.fpsFrames = 0;
        this.fpsAccum = 0;
      }
    }

    this.rafId = requestAnimationFrame(this.loop);
  };
}
