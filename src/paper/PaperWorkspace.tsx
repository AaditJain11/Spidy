import { useCallback, useEffect, useRef, useState } from 'react';
import type { Paper } from '../../shared/types.ts';
import { StageController } from '../stage/StageController.ts';
import { PaperView } from './PaperView.tsx';
import { SidePanel } from './SidePanel.tsx';

interface PaperWorkspaceProps {
  paper: Paper;
  onGoHome: () => void;
}

const STORAGE_SPEED = 'paperCrawler.speed';
const STORAGE_DENSITY = 'paperCrawler.density';
const STORAGE_PANEL = 'paperCrawler.panelOpen';

function readStoredNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const n = parseFloat(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  } catch {
    return fallback;
  }
}

function readStoredPanelOpen(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_PANEL);
    if (raw === null) return true;
    return raw !== '0' && raw !== 'false';
  } catch {
    return true;
  }
}

export function PaperWorkspace({ paper, onGoHome }: PaperWorkspaceProps) {
  const [speed, setSpeed] = useState(() => readStoredNumber(STORAGE_SPEED, 0.6, 0, 1));
  const [density, setDensity] = useState(() => readStoredNumber(STORAGE_DENSITY, 0.42, 0.1, 0.9));
  const [panelOpen, setPanelOpen] = useState(() => readStoredPanelOpen());
  const [paused, setPaused] = useState(false);
  const [autoCrawl, setAutoCrawl] = useState(false);
  const [cleanMode, setCleanMode] = useState(false);
  const [showFps, setShowFps] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fpsRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<StageController | null>(null);

  useEffect(() => {
    const viewportEl = viewportRef.current;
    const sheetEl = sheetRef.current;
    const articleEl = articleRef.current;
    const canvasEl = canvasRef.current;
    if (!viewportEl || !sheetEl || !articleEl || !canvasEl) return;

    const stage = new StageController({
      viewportEl,
      sheetEl,
      articleEl,
      canvasEl,
      fpsEl: fpsRef.current,
      paperId: paper.id,
      paperTitle: paper.title,
      initialSpeed: speed,
      initialDensity: density,
      onAutoCrawlStop: () => setAutoCrawl(false),
    });
    stageRef.current = stage;

    return () => {
      stage.destroy();
      stageRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper.id]);

  useEffect(() => {
    stageRef.current?.setSpeed(speed);
  }, [speed]);

  useEffect(() => {
    stageRef.current?.setDensity(density);
  }, [density]);

  useEffect(() => {
    stageRef.current?.setPaused(paused);
  }, [paused]);

  useEffect(() => {
    stageRef.current?.setAutoCrawl(autoCrawl);
  }, [autoCrawl]);

  useEffect(() => {
    stageRef.current?.setFpsElement(showFps ? fpsRef.current : null);
  }, [showFps]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      stageRef.current?.notifyLayoutChange();
    }, 430);
    return () => window.clearTimeout(timer);
  }, [panelOpen, cleanMode]);

  const handleSpeedChange = useCallback((val: number) => {
    const clamped = Math.min(1, Math.max(0, val));
    setSpeed(clamped);
    try {
      localStorage.setItem(STORAGE_SPEED, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const handleDensityChange = useCallback((val: number) => {
    const clamped = Math.min(0.9, Math.max(0.1, val));
    setDensity(clamped);
    try {
      localStorage.setItem(STORAGE_DENSITY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const togglePanel = useCallback(() => {
    setPanelOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_PANEL, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleClearMarks = useCallback(() => {
    stageRef.current?.clearMarks();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setPaused((p) => !p);
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        setAutoCrawl((a) => !a);
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        setCleanMode((c) => !c);
      } else if (e.key === 'Escape') {
        setCleanMode((c) => (c ? false : c));
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        togglePanel();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setShowFps((f) => !f);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePanel]);

  return (
    <div className={`workspace-shell${cleanMode ? ' is-clean' : ''}`}>
      <header className="toolbar">
        <button type="button" className="toolbar-home" onClick={onGoHome}>
          Paper Crawler
        </button>
        <span className="toolbar-id">arXiv:{paper.id}</span>

        <div className="toolbar-spacer" />

        {paused ? (
          <span className="toolbar-paused-pill">Paused · Space to resume</span>
        ) : null}

        <button
          type="button"
          className={`toolbar-btn${autoCrawl ? ' is-active' : ''}`}
          onClick={() => setAutoCrawl((a) => !a)}
        >
          Auto crawl <kbd>A</kbd>
        </button>
        <button
          type="button"
          className={`toolbar-btn${cleanMode ? ' is-active' : ''}`}
          onClick={() => setCleanMode((c) => !c)}
        >
          Clean <kbd>C</kbd>
        </button>
        <button
          type="button"
          className={`toolbar-btn${panelOpen ? ' is-active' : ''}`}
          onClick={togglePanel}
        >
          Panel <kbd>H</kbd>
        </button>
      </header>

      <div className="main-split">
        <div ref={viewportRef} className="paper-viewport">
          <PaperView paper={paper} sheetRef={sheetRef} articleRef={articleRef} />
        </div>

        <canvas ref={canvasRef} className="spider-canvas" />

        {showFps ? (
          <div ref={fpsRef} className="fps-hud">
            60 fps · 16.7 ms
          </div>
        ) : null}

        <SidePanel
          open={panelOpen}
          speed={speed}
          density={density}
          onSpeedChange={handleSpeedChange}
          onDensityChange={handleDensityChange}
          onClearMarks={handleClearMarks}
        />
      </div>
    </div>
  );
}
