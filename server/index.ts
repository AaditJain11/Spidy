import express from 'express';
import { PaperFetchError } from './arxivClient.ts';
import { getGeneralPaper, getPaper } from './paperService.ts';
import type { ApiErrorResponse } from '../shared/types.ts';

const PORT = 8787;

const app = express();

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/url', async (req, res) => {
  const target = typeof req.query.target === 'string' ? req.query.target : '';
  const refresh = req.query.refresh === '1' || req.query.refresh === 'true';

  if (!target.trim()) {
    const body: ApiErrorResponse = { error: 'bad_id', message: 'Missing target URL.' };
    res.status(400).json(body);
    return;
  }

  try {
    const paper = await getGeneralPaper(target, { refresh });
    res.json(paper);
  } catch (err) {
    if (err instanceof PaperFetchError) {
      const body: ApiErrorResponse = { error: err.code, message: err.message };
      res.status(err.status).json(body);
      return;
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    console.error('[api/url] internal error:', err);
    const body: ApiErrorResponse = { error: 'internal', message };
    res.status(500).json(body);
  }
});

app.get(/^\/api\/paper\/(.+)$/, async (req, res) => {
  const rawParam = req.params[0] ?? '';
  let decoded = rawParam;
  try {
    decoded = decodeURIComponent(rawParam);
  } catch {
    const body: ApiErrorResponse = { error: 'bad_id', message: 'Malformed arXiv ID in URL.' };
    res.status(400).json(body);
    return;
  }

  const refresh = req.query.refresh === '1' || req.query.refresh === 'true';

  try {
    const paper = await getPaper(decoded, { refresh });
    res.json(paper);
  } catch (err) {
    if (err instanceof PaperFetchError) {
      const body: ApiErrorResponse = { error: err.code, message: err.message };
      res.status(err.status).json(body);
      return;
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    console.error('[api/paper] internal error:', err);
    const body: ApiErrorResponse = { error: 'internal', message };
    res.status(500).json(body);
  }
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Spidy API listening on http://127.0.0.1:${PORT}`);
});
