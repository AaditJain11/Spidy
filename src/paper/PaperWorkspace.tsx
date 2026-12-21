import { useCallback, useEffect, useRef, useState } from 'react';
import type { Paper } from '../../shared/types.ts';
import { StageController } from '../stage/StageController.ts';
import { PaperView } from './PaperView.tsx';
import { SidePanel } from './SidePanel.tsx';

interface PaperWorkspaceProps {
  paper: Paper;
  onGoHome: () => void;
}

const STORAGE_SPEED = 'spidy.speed.v2';
const STORAGE_DENSITY = 'spidy.density';
const STORAGE_PANEL = 'spidy.panelOpen';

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

function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw !== '0' && raw !== 'false';
  } catch {
    return fallback;
  }
}

function readStoredPanelOpen(): boolean {
  if (typeof window !== 'undefined' && window.innerWidth <= 768) {
    return false;
  }
  return readStoredBool(STORAGE_PANEL, true);
}

export function PaperWorkspace({ paper, onGoHome }: PaperWorkspaceProps) {
  const [speed, setSpeed] = useState(() => readStoredNumber(STORAGE_SPEED, 0.22, 0, 1));
  const [density, setDensity] = useState(() => readStoredNumber(STORAGE_DENSITY, 0.42, 0.1, 0.9));
  const [panelOpen, setPanelOpen] = useState(() => readStoredPanelOpen());
  const [hideSpider, setHideSpider] = useState(false);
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
    stage.setHideSpider(hideSpider);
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
    stageRef.current?.setHideSpider(hideSpider);
  }, [hideSpider]);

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

  const toggleHideSpider = useCallback(() => {
    setHideSpider((prev) => {
      const next = !prev;
      if (next) {
        setAutoCrawl(false);
      }
      return next;
    });
  }, []);

  const toggleAutoCrawl = useCallback(() => {
    setAutoCrawl((prev) => {
      const next = !prev;
      if (next) {
        setHideSpider(false);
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
        toggleAutoCrawl();
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        toggleHideSpider();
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
  }, [togglePanel, toggleHideSpider, toggleAutoCrawl]);

  return (
    <div className={`workspace-shell${cleanMode ? ' is-clean' : ''}`}>
      <header className="toolbar">
        <button type="button" className="toolbar-home" onClick={onGoHome}>
          Spidy
        </button>
        <span className="toolbar-id">
          {paper.source === 'web'
            ? (() => {
                try {
                  return new URL(paper.absUrl).hostname.replace(/^www\./, '');
                } catch {
                  return 'web';
                }
              })()
            : `arXiv:${paper.id}`}
        </span>

        <div className="toolbar-spacer" />

        {paused ? (
          <span className="toolbar-paused-pill">
            <span className="btn-label-full">Paused · Space to resume</span>
            <span className="btn-label-short">Paused</span>
          </span>
        ) : null}

        <button
          type="button"
          className={`toolbar-btn${autoCrawl ? ' is-active' : ''}`}
          onClick={toggleAutoCrawl}
        >
          <span className="btn-label-full">Auto crawl</span>
          <span className="btn-label-short">Auto</span> <kbd>A</kbd>
        </button>
        <button
          type="button"
          className={`toolbar-btn${hideSpider ? ' is-active' : ''}`}
          onClick={toggleHideSpider}
        >
          <span className="btn-label-full">Hide spider</span>
          <span className="btn-label-short">Hide</span> <kbd>S</kbd>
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

        {panelOpen ? (
          <div className="panel-backdrop" onClick={togglePanel} aria-hidden="true" />
        ) : null}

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
          hideSpider={hideSpider}
          onSpeedChange={handleSpeedChange}
          onDensityChange={handleDensityChange}
          onToggleHideSpider={toggleHideSpider}
          onClearMarks={handleClearMarks}
        />
      </div>
    </div>
  );
}
