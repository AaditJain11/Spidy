import { useCallback, useEffect, useState } from 'react';
import { parsePaperInput } from '../shared/arxiv.ts';
import type { ApiErrorCode, ApiErrorResponse, Paper } from '../shared/types.ts';
import { StartPage } from './StartPage.tsx';
import { PaperWorkspace } from './paper/PaperWorkspace.tsx';

function isChromeExtension(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; paper: Paper }
  | { kind: 'error'; title: string; message: string; canRetry: boolean; isServerDown?: boolean };

function readPaperParam(): string | null {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('paper');
  return raw && raw.trim() ? raw.trim() : null;
}

function errorTitleFor(code: ApiErrorCode): string {
  switch (code) {
    case 'bad_id':
      return 'Could not open link';
    case 'not_found':
      return 'Paper not found';
    case 'arxiv_down':
      return 'Source is unreachable';
    case 'internal':
      return 'Could not load paper';
  }
}

function formatParamBadge(raw: string): string {
  const parsed = parsePaperInput(raw);
  if (!parsed) return raw;
  if (parsed.kind === 'arxiv') return `arXiv:${parsed.parsed.full}`;
  try {
    return new URL(parsed.url).hostname.replace(/^www\./, '');
  } catch {
    return parsed.url;
  }
}

export function App() {
  const [paperParam, setPaperParam] = useState<string | null>(() => readPaperParam());
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    const onPopState = () => {
      setPaperParam(readPaperParam());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateToPaper = useCallback((id: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('paper', id);
    window.history.pushState(null, '', url.toString());
    setPaperParam(id);
  }, []);

  const navigateHome = useCallback(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete('paper');
    window.history.pushState(null, '', url.toString());
    setPaperParam(null);
  }, []);

  useEffect(() => {
    if (!paperParam) return;

    const parsed = parsePaperInput(paperParam);
    if (!parsed) {
      setState({
        kind: 'error',
        title: 'Invalid link or ID',
        message: `"${paperParam}" is not a valid arXiv ID or http(s) URL.`,
        canRetry: false,
      });
      return;
    }

    const controller = new AbortController();
    setState({ kind: 'loading' });

    if (isChromeExtension()) {
      import('./ext/extensionPaperLoader.ts')
        .then(({ fetchPaperExtension, fetchGeneralPaperExtension }) =>
          parsed.kind === 'arxiv'
            ? fetchPaperExtension(parsed.parsed.full, controller.signal)
            : fetchGeneralPaperExtension(parsed.url, controller.signal),
        )
        .then((paper) => {
          setState({ kind: 'ready', paper });
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          const errCode =
            err && typeof err === 'object' && 'code' in err
              ? (err as { code: ApiErrorCode }).code
              : null;
          if (errCode) {
            setState({
              kind: 'error',
              title: errorTitleFor(errCode),
              message: err instanceof Error ? err.message : 'Unexpected error.',
              canRetry: errCode === 'arxiv_down' || errCode === 'internal',
            });
          } else {
            setState({
              kind: 'error',
              title: 'Could not load paper',
              message: err instanceof Error ? err.message : 'Unexpected error.',
              canRetry: true,
            });
          }
        });
      return () => controller.abort();
    }

    const endpoint =
      parsed.kind === 'arxiv'
        ? `/api/paper/${encodeURIComponent(parsed.parsed.full)}`
        : `/api/url?target=${encodeURIComponent(parsed.url)}`;

    fetch(endpoint, { signal: controller.signal })
      .then(async (res) => {
        if (res.ok) {
          const paper = (await res.json()) as Paper;
          setState({ kind: 'ready', paper });
          return;
        }
        let body: ApiErrorResponse | null = null;
        try {
          body = (await res.json()) as ApiErrorResponse;
        } catch {
          body = null;
        }
        if (body && body.error) {
          setState({
            kind: 'error',
            title: errorTitleFor(body.error),
            message: body.message,
            canRetry: body.error === 'arxiv_down' || body.error === 'internal',
          });
        } else {
          if (res.status === 502 || res.status === 504) {
            setState({
              kind: 'error',
              title: 'API server is not running',
              message: 'Could not reach the local Spidy server.',
              canRetry: true,
              isServerDown: true,
            });
          } else {
            setState({
              kind: 'error',
              title: 'Could not load paper',
              message: `Server returned HTTP ${res.status}.`,
              canRetry: true,
            });
          }
        }
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setState({
          kind: 'error',
          title: 'API server is not running',
          message: 'Could not reach the local Spidy server.',
          canRetry: true,
          isServerDown: true,
        });
      });

    return () => controller.abort();
  }, [paperParam, reloadNonce]);

  if (!paperParam) {
    return <StartPage onOpenPaper={navigateToPaper} />;
  }

  const badge = formatParamBadge(paperParam);

  if (state.kind === 'loading') {
    return (
      <div>
        <header className="toolbar">
          <button type="button" className="toolbar-home" onClick={navigateHome}>
            Spidy
          </button>
          <span className="toolbar-id">{badge}</span>
        </header>
        <div className="status-page-wrap">
          <div className="paper-sheet-shell" aria-label="Loading paper">
            <div className="skeleton-line skeleton-title" />
            <div className="skeleton-line skeleton-authors" />
            <div className="skeleton-line skeleton-chip" />
            <div className="skeleton-line" style={{ width: '98%' }} />
            <div className="skeleton-line" style={{ width: '94%' }} />
            <div className="skeleton-line" style={{ width: '96%' }} />
            <div className="skeleton-line" style={{ width: '78%' }} />
            <div className="skeleton-line skeleton-chip" />
            <div className="skeleton-line" style={{ width: '100%' }} />
            <div className="skeleton-line" style={{ width: '92%' }} />
            <div className="skeleton-line" style={{ width: '95%' }} />
            <div className="skeleton-line" style={{ width: '64%' }} />
          </div>
        </div>
      </div>
    );
  }

  if (state.kind === 'error') {
    return (
      <div>
        <header className="toolbar">
          <button type="button" className="toolbar-home" onClick={navigateHome}>
            Spidy
          </button>
          <span className="toolbar-id">{badge}</span>
        </header>
        <div className="status-page-wrap">
          <div className="error-card">
            <h2 className="error-title">{state.title}</h2>
            <p className="error-message">
              {state.message}
              {state.isServerDown ? (
                <>
                  {' '}
                  Start both the API and web app with <code>npm run dev</code>.
                </>
              ) : null}
            </p>
            <div className="error-actions">
              <button type="button" className="btn-secondary" onClick={navigateHome}>
                Back
              </button>
              {state.canRetry ? (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setReloadNonce((n) => n + 1)}
                >
                  Try again
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return <PaperWorkspace key={state.paper.id} paper={state.paper} onGoHome={navigateHome} />;
}
