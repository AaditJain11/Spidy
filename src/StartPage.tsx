import { useState, type FormEvent } from 'react';
import { parsePaperInput } from '../shared/arxiv.ts';

interface StartPageProps {
  onOpenPaper: (id: string) => void;
}

export function StartPage({ onOpenPaper }: StartPageProps) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      setError('Paste a link or arXiv ID first');
      return;
    }
    const parsed = parsePaperInput(trimmed);
    if (!parsed) {
      setError('Paste a valid arXiv ID or http(s) URL');
      return;
    }
    setError(null);
    onOpenPaper(parsed.kind === 'arxiv' ? parsed.parsed.full : parsed.url);
  };

  return (
    <main className="start-screen">
      <div className="start-card">
        <h1 className="start-title">Spidy</h1>
        <p className="start-tagline">Let a spider crawl over a paper.</p>

        <form className="start-form" onSubmit={handleSubmit} noValidate>
          <input
            type="text"
            className={`start-input${error ? ' is-error' : ''}`}
            placeholder="Paste an arXiv link or paper URL"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) setError(null);
            }}
            autoFocus
            aria-label="arXiv link or paper URL"
          />
          <button type="submit" className="start-go">
            Go
          </button>
        </form>

        <p className="start-error" role="alert">
          {error ?? ''}
        </p>

        <p className="start-example">
          <button
            type="button"
            className="start-example-link"
            onClick={() => onOpenPaper('1706.03762')}
          >
            Try 1706.03762
          </button>
        </p>
      </div>
    </main>
  );
}
