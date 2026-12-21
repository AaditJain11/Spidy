import { arxivCacheKey, parseArxivId } from '../../shared/arxiv.ts';
import { parseGeneralHtml } from '../../shared/generalParser.ts';
import {
  CURRENT_PARSER_VERSION,
  extractLicense,
  parseAtomXml,
  parsePaper,
} from '../../shared/paperParser.ts';
import type { ApiErrorCode, Paper } from '../../shared/types.ts';

export class ExtensionFetchError extends Error {
  readonly code: ApiErrorCode;

  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const DB_NAME = 'spidy-cache';
const STORE_NAME = 'papers';
const DB_VERSION = 1;
const FETCH_TIMEOUT_MS = 20_000;
const API_MIN_GAP_MS = 3_000;

let apiQueue: Promise<void> = Promise.resolve();
let lastApiEnd = 0;
const inFlight = new Map<string, Promise<Paper>>();

function enqueueApi<T>(fn: () => Promise<T>): Promise<T> {
  const run = apiQueue.then(async () => {
    const waitMs = Math.max(0, lastApiEnd + API_MIN_GAP_MS - Date.now());
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }
    try {
      return await fn();
    } finally {
      lastApiEnd = Date.now();
    }
  });
  apiQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readCached(key: string): Promise<Paper | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const paper = req.result as Paper | undefined;
        if (paper && paper.parserVersion === CURRENT_PARSER_VERSION) {
          resolve(paper);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeCached(key: string, paper: Paper): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(paper, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Cache write is best-effort
  }
}

async function fetchWithTimeout(
  url: string,
  externalSignal?: AbortSignal,
): Promise<{ status: number; url: string; contentType: string; text: string }> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') ?? '';
    const text = await res.text();
    return { status: res.status, url: res.url, contentType, text };
  } finally {
    window.clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

function isValidLatexml(html: string, finalUrl: string): boolean {
  if (/\/abs\//i.test(finalUrl)) return false;
  return html.includes('ltx_document') && html.includes('ltx_title');
}

export async function fetchPaperExtension(
  rawId: string,
  signal?: AbortSignal,
): Promise<Paper> {
  const parsed = parseArxivId(rawId);
  if (!parsed) {
    throw new ExtensionFetchError('bad_id', `Invalid arXiv identifier: "${rawId}".`);
  }

  const key = arxivCacheKey(parsed);
  const cached = await readCached(key);
  if (cached) return cached;

  const existing = inFlight.get(key);
  if (existing) return existing;

  const job = (async (): Promise<Paper> => {
    const apiUrl = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(parsed.full)}`;

    const htmlFetchPromise = (async (): Promise<{
      html: string | null;
      source: 'arxiv-html' | 'ar5iv' | 'abstract-only';
    }> => {
      try {
        const r1 = await fetchWithTimeout(`https://arxiv.org/html/${parsed.full}`, signal);
        if (r1.status >= 200 && r1.status < 300 && isValidLatexml(r1.text, r1.url)) {
          return { html: r1.text, source: 'arxiv-html' };
        }
      } catch {
        // Fall through to ar5iv
      }

      try {
        const r2 = await fetchWithTimeout(`https://ar5iv.labs.arxiv.org/html/${parsed.full}`, signal);
        if (r2.status >= 200 && r2.status < 300 && isValidLatexml(r2.text, r2.url)) {
          return { html: r2.text, source: 'ar5iv' };
        }
      } catch {
        // Fall through to abstract-only
      }

      return { html: null, source: 'abstract-only' };
    })();

    let apiRes: { status: number; url: string; text: string };
    try {
      apiRes = await enqueueApi(() => fetchWithTimeout(apiUrl, signal));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) {
        throw err;
      }
      throw new ExtensionFetchError(
        'arxiv_down',
        `Could not reach arXiv metadata API (${err instanceof Error ? err.message : 'network error'}).`,
      );
    }

    if (apiRes.status >= 500) {
      throw new ExtensionFetchError('arxiv_down', `arXiv API returned HTTP ${apiRes.status}.`);
    }
    if (apiRes.status === 404 || apiRes.status === 400) {
      throw new ExtensionFetchError('not_found', `Paper arXiv:${parsed.full} was not found.`);
    }
    if (apiRes.status < 200 || apiRes.status >= 300) {
      throw new ExtensionFetchError(
        'arxiv_down',
        `Unexpected status ${apiRes.status} from arXiv API.`,
      );
    }

    const meta = parseAtomXml(apiRes.text, parsed.full);
    if (!meta) {
      throw new ExtensionFetchError('not_found', `Paper arXiv:${parsed.full} was not found.`);
    }

    const { html, source } = await htmlFetchPromise;

    let absHtml: string | null = null;
    if (!extractLicense(html, null)) {
      try {
        const rAbs = await fetchWithTimeout(`https://arxiv.org/abs/${parsed.full}`, signal);
        if (rAbs.status >= 200 && rAbs.status < 300) {
          absHtml = rAbs.text;
        }
      } catch {
        // Optional license fallback
      }
    }

    const paper = parsePaper({
      id: parsed.full,
      meta,
      html,
      absHtml,
      source,
    });

    await writeCached(key, paper);
    return paper;
  })().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, job);
  return job;
}

export async function fetchGeneralPaperExtension(
  rawUrl: string,
  signal?: AbortSignal,
): Promise<Paper> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new ExtensionFetchError('bad_id', `Invalid URL: "${rawUrl}".`);
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new ExtensionFetchError('bad_id', 'Only http and https URLs are supported.');
  }

  const normalizedUrl = parsedUrl.toString();
  const key = `web:${normalizedUrl}`;
  const cached = await readCached(key);
  if (cached) return cached;

  const existing = inFlight.get(key);
  if (existing) return existing;

  const job = (async (): Promise<Paper> => {
    let res: { status: number; url: string; contentType: string; text: string };
    try {
      res = await fetchWithTimeout(normalizedUrl, signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) {
        throw err;
      }
      throw new ExtensionFetchError(
        'arxiv_down',
        `Could not load ${normalizedUrl} (${err instanceof Error ? err.message : 'network error'}).`,
      );
    }

    if (res.status === 404) {
      throw new ExtensionFetchError('not_found', `Page not found (HTTP 404): ${normalizedUrl}`);
    }
    if (res.status < 200 || res.status >= 300) {
      throw new ExtensionFetchError('arxiv_down', `Upstream returned HTTP ${res.status}.`);
    }
    if (/application\/pdf/i.test(res.contentType)) {
      throw new ExtensionFetchError(
        'bad_id',
        'Direct PDF files outside arXiv are not supported yet—open an HTML paper or article page instead.',
      );
    }
    if (res.contentType && !/html|xml|text/i.test(res.contentType)) {
      throw new ExtensionFetchError(
        'bad_id',
        `Unsupported content type (${res.contentType})—Spidy reads HTML papers and articles.`,
      );
    }

    const paper = parseGeneralHtml(res.text, res.url || normalizedUrl);
    await writeCached(key, paper);
    return paper;
  })().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, job);
  return job;
}
