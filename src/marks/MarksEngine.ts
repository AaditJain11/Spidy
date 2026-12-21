import {
  analyzeWords,
  fnv1a32,
  isMeaningfulWord,
  rand01,
  type SpecialRole,
} from './wordAnalysis.ts';

export type MarkStyle = 'box' | 'cyan' | 'bold' | 'orange' | 'magenta' | 'green' | 'pink';

export interface Vec2Hit {
  x: number;
  y: number;
}

interface WordBox {
  index: number;
  el: HTMLElement;
  text: string;
  isCite: boolean;
  meaningful: boolean;
  specialRole: SpecialRole;
  pairIndex: number | null;
  isModelName: boolean;
  paraId: number;
  paraEl: HTMLElement;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  decided: boolean;
  markedClass: string | null;
}

const CELL_SIZE = 64;

const STYLE_CUMULATIVE: Array<{ upTo: number; style: MarkStyle; shaped: boolean }> = [
  { upTo: 0.34, style: 'box', shaped: true },
  { upTo: 0.58, style: 'cyan', shaped: false }, // cyan handled as run
  { upTo: 0.67, style: 'bold', shaped: false },
  { upTo: 0.77, style: 'orange', shaped: true },
  { upTo: 0.85, style: 'magenta', shaped: true },
  { upTo: 0.93, style: 'green', shaped: false },
  { upTo: 1.01, style: 'pink', shaped: false },
];

function pickStyle(u: number): { style: MarkStyle; shaped: boolean } {
  for (const entry of STYLE_CUMULATIVE) {
    if (u < entry.upTo) return { style: entry.style, shaped: entry.shaped };
  }
  return { style: 'pink', shaped: false };
}

function cellKey(gx: number, gy: number): number {
  return ((gx & 0xffff) << 16) | (gy & 0xffff);
}

export class MarksEngine {
  private sheetEl: HTMLElement;
  private articleEl: HTMLElement;
  private seed: number;
  private title: string;

  private words: WordBox[] = [];
  private paraList: HTMLElement[] = [];
  private paraWords: number[][] = [];
  private grid = new Map<number, number[]>();

  private activeTimeouts = new Set<number>();
  private activePopEls = new Set<HTMLElement>();

  private modelTriggered = false;
  private clearCooldownOrigin: { x: number; y: number } | null = null;
  private clearedViewTopY: number | null = null;
  private viewportMarkBudget = 0;
  private onReflow?: (paraId: number, deltaY: number) => void;
  private onWordMarked?: (x: number, y: number, delayMs: number, isSpecial: boolean) => void;

  constructor(
    paperId: string,
    title: string,
    sheetEl: HTMLElement,
    articleEl: HTMLElement,
    onReflow?: (paraId: number, deltaY: number) => void,
    onWordMarked?: (x: number, y: number, delayMs: number, isSpecial: boolean) => void,
  ) {
    this.seed = fnv1a32(paperId);
    this.title = title;
    this.sheetEl = sheetEl;
    this.articleEl = articleEl;
    this.onReflow = onReflow;
    this.onWordMarked = onWordMarked;

    this.initWords();
    this.measureAll();
  }

  private initWords(): void {
    const spans = Array.from(this.articleEl.querySelectorAll<HTMLElement>('span.w[data-i]'));
    const paraMap = new Map<HTMLElement, number>();
    this.paraList = [];
    this.paraWords = [];

    const tokenInputs = spans.map((el) => {
      const paraEl =
        (el.closest('.paper-p, .paper-authors, .paper-notices p') as HTMLElement | null) ??
        this.articleEl;
      let paraId = paraMap.get(paraEl);
      if (paraId === undefined) {
        paraId = this.paraList.length;
        paraMap.set(paraEl, paraId);
        this.paraList.push(paraEl);
        this.paraWords.push([]);
      }
      const text = (el.textContent ?? '').trim();
      const isCite = el.classList.contains('cite');
      return { el, paraEl, paraId, text, isCite };
    });

    const analysis = analyzeWords(
      this.title,
      tokenInputs.map((t) => ({ text: t.text, paraId: t.paraId, isCite: t.isCite })),
    );

    this.words = tokenInputs.map((tok, i) => {
      this.paraWords[tok.paraId].push(i);
      return {
        index: i,
        el: tok.el,
        text: tok.text,
        isCite: tok.isCite,
        meaningful: isMeaningfulWord(tok.text, tok.isCite),
        specialRole: analysis.specialRoles[i],
        pairIndex: analysis.pairIndex[i],
        isModelName: analysis.modelName !== null && tok.text === analysis.modelName,
        paraId: tok.paraId,
        paraEl: tok.paraEl,
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        cx: 0,
        cy: 0,
        decided: false,
        markedClass: null,
      };
    });
  }

  measureAll(): void {
    const sheetRect = this.sheetEl.getBoundingClientRect();
    for (const word of this.words) {
      const r = word.el.getBoundingClientRect();
      word.x = r.left - sheetRect.left;
      word.y = r.top - sheetRect.top;
      word.w = r.width;
      word.h = r.height;
      word.cx = word.x + word.w * 0.5;
      word.cy = word.y + word.h * 0.5;
    }
    this.rebuildGrid();
  }

  private rebuildGrid(): void {
    this.grid.clear();
    for (let i = 0; i < this.words.length; i++) {
      const w = this.words[i];
      if (w.w <= 0 || w.h <= 0) continue;
      const gx = Math.floor(w.cx / CELL_SIZE);
      const gy = Math.floor(w.cy / CELL_SIZE);
      const key = cellKey(gx, gy);
      let bucket = this.grid.get(key);
      if (!bucket) {
        bucket = [];
        this.grid.set(key, bucket);
      }
      bucket.push(i);
    }
  }

  private scheduleTimeout(delayMs: number, fn: () => void): void {
    if (delayMs <= 0) {
      fn();
      return;
    }
    const id = window.setTimeout(() => {
      this.activeTimeouts.delete(id);
      fn();
    }, delayMs);
    this.activeTimeouts.add(id);
  }

  private applyPopStyle(word: WordBox, style: MarkStyle, delayMs: number): void {
    const cls = `mark-${style}`;
    word.markedClass = cls;
    const totalDelay = 65 + delayMs;
    this.onWordMarked?.(word.cx, word.cy, totalDelay, false);

    this.scheduleTimeout(totalDelay, () => {
      if (word.markedClass !== cls) return;
      if (word.el.getClientRects().length > 1) {
        word.el.classList.add(cls);
        return;
      }

      const overlay = document.createElement('span');
      overlay.className = 'mark-pop-overlay';
      overlay.style.left = `${word.x}px`;
      overlay.style.top = `${word.y}px`;
      overlay.style.width = `${word.w}px`;
      overlay.style.height = `${word.h}px`;

      if (style === 'box') {
        overlay.style.boxShadow = 'inset 0 0 0 1.5px rgba(38, 34, 28, 0.78)';
      } else if (style === 'cyan') {
        overlay.style.backgroundColor = '#66d6cf';
      } else if (style === 'orange') {
        overlay.style.backgroundColor = '#ef6c56';
        overlay.style.boxShadow = 'inset 0 0 0 1px rgba(145, 42, 24, 0.55)';
      } else if (style === 'magenta') {
        overlay.style.backgroundColor = '#d93bb1';
      }

      this.sheetEl.appendChild(overlay);
      this.activePopEls.add(overlay);

      this.scheduleTimeout(122, () => {
        if (this.activePopEls.has(overlay)) {
          overlay.remove();
          this.activePopEls.delete(overlay);
        }
        if (word.markedClass === cls) {
          word.el.classList.add(cls);
        }
      });
    });
  }

  private applyPlainStyle(
    word: WordBox,
    cls: string,
    delayMs: number,
    isSpecial = false,
  ): void {
    word.markedClass = cls;
    const totalDelay = 65 + delayMs;
    this.onWordMarked?.(word.cx, word.cy, totalDelay, isSpecial);
    this.scheduleTimeout(totalDelay, () => {
      if (word.markedClass === cls) {
        word.el.classList.add(cls);
      }
    });
  }

  private triggerModelName(word: WordBox): void {
    this.modelTriggered = true;
    word.decided = true;
    word.markedClass = 'mark-model';
    this.onWordMarked?.(word.cx, word.cy, 70, true);

    const paraEl = word.paraEl;
    const oldParaH = paraEl.getBoundingClientRect().height;
    word.el.classList.add('mark-model');

    const sheetRect = this.sheetEl.getBoundingClientRect();
    const newParaH = paraEl.getBoundingClientRect().height;
    const deltaY = newParaH - oldParaH;

    // Re-measure only words in this paragraph
    for (const wi of this.paraWords[word.paraId]) {
      const w = this.words[wi];
      const r = w.el.getBoundingClientRect();
      w.x = r.left - sheetRect.left;
      w.y = r.top - sheetRect.top;
      w.w = r.width;
      w.h = r.height;
      w.cx = w.x + w.w * 0.5;
      w.cy = w.y + w.h * 0.5;
    }

    // Shift all words after this paragraph by the measured vertical offset
    if (Math.abs(deltaY) > 0.1) {
      for (let i = 0; i < this.words.length; i++) {
        const w = this.words[i];
        if (w.paraId > word.paraId) {
          w.y += deltaY;
          w.cy += deltaY;
        }
      }
    }

    this.rebuildGrid();
    if (Math.abs(deltaY) > 0.1) {
      this.onReflow?.(word.paraId, deltaY);
    }
  }

  private triggerCyanRun(startIdx: number, baseDelay: number): void {
    const startWord = this.words[startIdx];
    const runLen = 2 + Math.floor(rand01(this.seed, startIdx, 3) * 7);
    let count = 0;

    for (let j = startIdx; j < this.words.length && count < runLen; j++) {
      const w = this.words[j];
      if (w.paraId !== startWord.paraId) break;
      if ((j > startIdx && w.decided) || w.specialRole !== null || (w.isModelName && !this.modelTriggered)) {
        break;
      }
      if (!w.meaningful) {
        // Filler words inside the run are skipped, not highlighted
        continue;
      }
      w.decided = true;
      this.applyPopStyle(w, 'cyan', baseDelay + count * 28);
      count += 1;
    }
  }

  private decideWord(word: WordBox, density: number): boolean {
    if (word.decided) return false;

    // Model name (first time reached in the paper)
    if (word.isModelName && !this.modelTriggered) {
      this.triggerModelName(word);
      return true;
    }

    // Key results (always marked regardless of density)
    if (word.specialRole !== null) {
      word.decided = true;
      const delay = rand01(this.seed, word.index, 4) * 35;
      this.applyPlainStyle(
        word,
        word.specialRole === 'kr-num' ? 'mark-kr-num' : 'mark-kr-unit',
        delay,
        true,
      );
      if (word.pairIndex !== null) {
        const mate = this.words[word.pairIndex];
        if (mate && !mate.decided && mate.specialRole !== null) {
          mate.decided = true;
          this.applyPlainStyle(
            mate,
            mate.specialRole === 'kr-num' ? 'mark-kr-num' : 'mark-kr-unit',
            delay,
            true,
          );
        }
      }
      return true;
    }

    // Normal meaningful words
    word.decided = true;
    if (!word.meaningful) return false;
    if (rand01(this.seed, word.index, 1) >= density) return false;

    const baseDelay = rand01(this.seed, word.index, 4) * 70;
    const chosen = pickStyle(rand01(this.seed, word.index, 2));
    if (chosen.style === 'cyan') {
      this.triggerCyanRun(word.index, baseDelay);
    } else if (chosen.shaped) {
      this.applyPopStyle(word, chosen.style, baseDelay);
    } else {
      this.applyPlainStyle(word, `mark-${chosen.style}`, baseDelay);
    }
    return true;
  }

  updateViewport(
    viewTopY: number,
    viewBottomY: number,
    lineHeight: number,
    density: number,
    dt: number,
    speed: number,
  ): Vec2Hit | null {
    if (this.clearedViewTopY !== null) {
      if (Math.abs(viewTopY - this.clearedViewTopY) < 1.5 * lineHeight) {
        return null;
      }
      this.clearedViewTopY = null;
    }

    // Line-by-line pace controlled by the speed slider (0..1)
    const wordsPerSec = 3.5 + 26 * Math.min(1, Math.max(0, speed));
    this.viewportMarkBudget = Math.min(3, this.viewportMarkBudget + dt * wordsPerSec);
    const maxMarks = Math.floor(this.viewportMarkBudget);
    if (maxMarks <= 0) {
      return null;
    }

    let markedCount = 0;
    let lastTarget: Vec2Hit | null = null;
    const topBound = viewTopY + 4;
    const bottomBound = viewBottomY - 4;

    for (let i = 0; i < this.words.length; i++) {
      const word = this.words[i];
      if (word.decided) continue;
      if (word.w <= 0 || word.h <= 0) continue;
      if (word.cy < topBound || word.cy > bottomBound) continue;

      if (this.decideWord(word, density)) {
        lastTarget = { x: word.cx, y: word.cy };
        markedCount += 1;
        this.viewportMarkBudget = Math.max(0, this.viewportMarkBudget - 1);
        if (markedCount >= maxMarks) {
          break;
        }
      }
    }

    return lastTarget;
  }

  updateAt(
    spiderX: number,
    spiderY: number,
    lineHeight: number,
    maxSpeedSeen: number,
    density: number,
  ): void {
    if (maxSpeedSeen <= 30) return;

    if (this.clearCooldownOrigin) {
      const d = Math.hypot(
        spiderX - this.clearCooldownOrigin.x,
        spiderY - this.clearCooldownOrigin.y,
      );
      if (d < 1.5 * lineHeight) return;
      this.clearCooldownOrigin = null;
    }

    const rx = 4.025 * lineHeight;
    const ry = 2.3 * lineHeight;
    const invRx2 = 1 / (rx * rx);
    const invRy2 = 1 / (ry * ry);

    const minGx = Math.floor((spiderX - rx) / CELL_SIZE);
    const maxGx = Math.floor((spiderX + rx) / CELL_SIZE);
    const minGy = Math.floor((spiderY - ry) / CELL_SIZE);
    const maxGy = Math.floor((spiderY + ry) / CELL_SIZE);

    for (let gy = minGy; gy <= maxGy; gy++) {
      for (let gx = minGx; gx <= maxGx; gx++) {
        const bucket = this.grid.get(cellKey(gx, gy));
        if (!bucket) continue;

        for (let b = 0; b < bucket.length; b++) {
          const word = this.words[bucket[b]];
          if (word.decided) continue;

          const dx = word.cx - spiderX;
          const dy = word.cy - spiderY;
          if (dx * dx * invRx2 + dy * dy * invRy2 > 1) continue;

          this.decideWord(word, density);
        }
      }
    }
  }

  cancelPending(): void {
    for (const id of this.activeTimeouts) {
      window.clearTimeout(id);
    }
    this.activeTimeouts.clear();

    for (const el of this.activePopEls) {
      el.remove();
    }
    this.activePopEls.clear();

    for (const word of this.words) {
      if (word.markedClass && !word.el.classList.contains(word.markedClass)) {
        word.markedClass = null;
        word.decided = false;
      }
    }
  }

  clear(spiderX: number, spiderY: number, viewTopY?: number): void {
    for (const id of this.activeTimeouts) {
      window.clearTimeout(id);
    }
    this.activeTimeouts.clear();

    for (const el of this.activePopEls) {
      el.remove();
    }
    this.activePopEls.clear();

    const hadModelReflow = this.modelTriggered;
    this.modelTriggered = false;
    this.clearCooldownOrigin = { x: spiderX, y: spiderY };
    this.clearedViewTopY = viewTopY ?? null;
    this.viewportMarkBudget = 0;

    for (const word of this.words) {
      word.decided = false;
      if (word.markedClass) {
        word.el.classList.remove(word.markedClass);
        word.markedClass = null;
      }
    }

    if (hadModelReflow) {
      this.measureAll();
    }
  }

  destroy(): void {
    for (const id of this.activeTimeouts) {
      window.clearTimeout(id);
    }
    this.activeTimeouts.clear();
    for (const el of this.activePopEls) {
      el.remove();
    }
    this.activePopEls.clear();
  }
}
