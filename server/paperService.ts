import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { arxivCacheKey, parseArxivId } from '../shared/arxiv.ts';
import { parseGeneralHtml } from '../shared/generalParser.ts';
import type { Paper } from '../shared/types.ts';
import {
  fetchAbsPage,
  fetchAtomMetadata,
  fetchPaperHtml,
  PaperFetchError,
  parseAtomXml,
} from './arxivClient.ts';
import {
  CURRENT_PARSER_VERSION,
  readCachedPaper,
  readRawBundle,
  writeCachedPaper,
  writeRawBundle,
} from './cache.ts';
import { extractLicense, parsePaper } from '../shared/paperParser.ts';

const inFlight = new Map<string, Promise<Paper>>();

export async function getPaper(rawId: string, options?: { refresh?: boolean }): Promise<Paper> {
  const parsed = parseArxivId(rawId);
  if (!parsed) {
    throw new PaperFetchError('bad_id', 400, `Invalid arXiv identifier: "${rawId}".`);
  }

  const key = arxivCacheKey(parsed);
  const refresh = Boolean(options?.refresh);

  if (!refresh) {
    const cached = await readCachedPaper(key);
    if (cached) {
      return cached;
    }

    const existing = inFlight.get(key);
    if (existing) {
      return existing;
    }
  }

  const promise = loadPaper(parsed.full, key, refresh).finally(() => {
    inFlight.delete(key);
  });

  if (!refresh) {
    inFlight.set(key, promise);
  }

  return promise;
}

async function loadPaper(id: string, key: string, refresh: boolean): Promise<Paper> {
  if (!refresh) {
    const raw = await readRawBundle(key);
    if (raw) {
      const meta = parseAtomXml(raw.atomXml, id);
      const paper = parsePaper({
        id,
        meta,
        html: raw.html,
        absHtml: raw.absHtml,
        source: raw.meta.htmlSource,
      });
      await writeCachedPaper(key, paper);
      return paper;
    }
  }

  const [{ xml: atomXml, meta }, { html, source, htmlUrl }] = await Promise.all([
    fetchAtomMetadata(id),
    fetchPaperHtml(id),
  ]);

  let absHtml: string | null = null;
  if (!extractLicense(html, null)) {
    absHtml = await fetchAbsPage(id);
  }

  await writeRawBundle(key, {
    atomXml,
    html,
    absHtml,
    meta: {
      htmlSource: source,
      htmlUrl,
      absUrl: meta.absUrl,
    },
  });

  const paper = parsePaper({
    id,
    meta,
    html,
    absHtml,
    source,
  });

  await writeCachedPaper(key, paper);
  return paper;
}

function urlCacheKey(url: string): string {
  const hash = crypto.createHash('sha256').update(url).digest('hex').slice(0, 16);
  return `web_${hash}`;
}

export async function getGeneralPaper(
  rawUrl: string,
  options?: { refresh?: boolean },
): Promise<Paper> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new PaperFetchError('bad_id', 400, `Invalid URL: "${rawUrl}".`);
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new PaperFetchError('bad_id', 400, 'Only http and https URLs are supported.');
  }

  const normalizedUrl = parsedUrl.toString();
  const key = urlCacheKey(normalizedUrl);
  const refresh = Boolean(options?.refresh);

  if (!refresh) {
    const cached = await readCachedPaper(key);
    if (cached && cached.parserVersion === CURRENT_PARSER_VERSION) {
      return cached;
    }

    const existing = inFlight.get(key);
    if (existing) {
      return existing;
    }
  }

  const promise = loadGeneralPaper(normalizedUrl, key, refresh).finally(() => {
    inFlight.delete(key);
  });

  if (!refresh) {
    inFlight.set(key, promise);
  }

  return promise;
}

async function loadGeneralPaper(url: string, key: string, refresh: boolean): Promise<Paper> {
  const rawHtmlPath = path.resolve(process.cwd(), 'cache', 'raw', `${key}.html`);
  if (!refresh) {
    try {
      const html = await fs.readFile(rawHtmlPath, 'utf8');
      const paper = parseGeneralHtml(html, url);
      await writeCachedPaper(key, paper);
      return paper;
    } catch {
      // Cache miss -> fetch
    }
  }

  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        'User-Agent': 'Spidy/1.0 (local reading tool)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new PaperFetchError(
      'arxiv_down',
      502,
      `Could not reach ${url} (${err instanceof Error ? err.message : 'network error'}).`,
    );
  }

  if (res.status === 404) {
    throw new PaperFetchError('not_found', 404, `Page not found (HTTP 404): ${url}`);
  }
  if (!res.ok) {
    throw new PaperFetchError('arxiv_down', 502, `Upstream returned HTTP ${res.status} for ${url}.`);
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (/application\/pdf/i.test(contentType)) {
    throw new PaperFetchError(
      'bad_id',
      400,
      'Direct PDF files outside arXiv are not supported yet—open an HTML paper or article page instead.',
    );
  }
  if (contentType && !/html|xml|text/i.test(contentType)) {
    throw new PaperFetchError(
      'bad_id',
      400,
      `Unsupported content type (${contentType})—Spidy reads HTML papers and articles.`,
    );
  }

  const html = await res.text();
  await fs.mkdir(path.dirname(rawHtmlPath), { recursive: true });
  await fs.writeFile(rawHtmlPath, html, 'utf8');

  const paper = parseGeneralHtml(html, res.url || url);
  await writeCachedPaper(key, paper);
  return paper;
}
