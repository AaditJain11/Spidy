import { useEffect, useRef } from 'react';
import { SpiderPreviewRunner } from '../spider/SpiderPreview.ts';

interface SidePanelProps {
  open: boolean;
  speed: number;
  density: number;
  hideSpider: boolean;
  onSpeedChange: (val: number) => void;
  onDensityChange: (val: number) => void;
  onToggleHideSpider: () => void;
  onClearMarks: () => void;
}

export function SidePanel({
  open,
  speed,
  density,
  hideSpider,
  onSpeedChange,
  onDensityChange,
  onToggleHideSpider,
  onClearMarks,
}: SidePanelProps) {
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const runnerRef = useRef<SpiderPreviewRunner | null>(null);
  const speedRef = useRef(speed);
  speedRef.current = speed;

  useEffect(() => {
    if (!open) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    if (!runnerRef.current) {
      runnerRef.current = new SpiderPreviewRunner();
    }
    const runner = runnerRef.current;

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      runner.frame(canvas, dt, speedRef.current);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [open]);

  const speedPct = Math.round(speed * 100);
  const densityNorm = ((density - 0.1) / 0.8) * 100;
  const densityPct = Math.round(density * 100);

  return (
    <aside className={`side-panel-wrap${open ? '' : ' is-hidden'}`} aria-hidden={!open}>
      <div className="side-panel-inner">
        <div>
          <h3 className="panel-label">Spider</h3>
          <div className="spider-card">
            <canvas ref={previewCanvasRef} className="spider-preview-canvas" />
            <div className="spider-card-text">
              <strong>Spidy.</strong> Swings above the page and shoots webs to mark words.
            </div>
          </div>
        </div>

        <div>
          <h3 className="panel-label">Settings</h3>

          <div className="setting-row">
            <div className="setting-header">
              <span>Speed</span>
              <span className="setting-value">{speedPct}</span>
            </div>
            <input
              type="range"
              className="brown-slider"
              min={0}
              max={1}
              step={0.01}
              value={speed}
              onChange={(e) => onSpeedChange(parseFloat(e.target.value))}
              style={{
                background: `linear-gradient(to right, var(--brown) 0%, var(--brown) ${speedPct}%, #e2dacb ${speedPct}%, #e2dacb 100%)`,
              }}
              aria-label="Spider speed"
            />
          </div>

          <div className="setting-row">
            <div className="setting-header">
              <span>Highlight density</span>
              <span className="setting-value">{densityPct}%</span>
            </div>
            <input
              type="range"
              className="brown-slider"
              min={0.1}
              max={0.9}
              step={0.01}
              value={density}
              onChange={(e) => onDensityChange(parseFloat(e.target.value))}
              style={{
                background: `linear-gradient(to right, var(--brown) 0%, var(--brown) ${densityNorm}%, #e2dacb ${densityNorm}%, #e2dacb 100%)`,
              }}
              aria-label="Highlight density"
            />
          </div>

          <div className="panel-btn-group">
            <button
              type="button"
              className={`panel-clear-btn${hideSpider ? ' is-active' : ''}`}
              onClick={onToggleHideSpider}
            >
              {hideSpider ? 'Show spider' : 'Hide spider'}
            </button>
            <button type="button" className="panel-clear-btn" onClick={onClearMarks}>
              Clear marks
            </button>
          </div>
        </div>

        <div className="panel-keys-section">
          <h3 className="panel-label">Keys</h3>
          <ul className="keys-list">
            <li>
              <span>Pause / resume</span>
              <kbd>Space</kbd>
            </li>
            <li>
              <span>Auto crawl</span>
              <kbd>A</kbd>
            </li>
            <li>
              <span>Hide / show spider</span>
              <kbd>S</kbd>
            </li>
            <li>
              <span>Clean mode</span>
              <kbd>C</kbd>
            </li>
            <li>
              <span>Toggle panel</span>
              <kbd>H</kbd>
            </li>
            <li>
              <span>Frame rate</span>
              <kbd>F</kbd>
            </li>
          </ul>
        </div>
      </div>
    </aside>
  );
}
