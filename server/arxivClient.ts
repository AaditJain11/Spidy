import type { ApiErrorCode } from '../shared/types.ts';
import { parseAtomXml as parseAtomXmlShared, type AtomMetadata } from '../shared/paperParser.ts';

const USER_AGENT = 'Spidy/1.0 (local reading tool)';
const FETCH_TIMEOUT_MS = 20_000;
const API_MIN_GAP_MS = 3_000;

export class PaperFetchError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;

  constructor(code: ApiErrorCode, status: number, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

let apiQueue: Promise<void> = Promise.resolve();
let lastApiEndTime = 0;

function enqueueApiCall<T>(fn: () => Promise<T>): Promise<T> {
  const run = apiQueue.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, lastApiEndTime + API_MIN_GAP_MS - now);
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    try {
      return await fn();
    } finally {
      lastApiEndTime = Date.now();
    }
  });
  apiQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function fetchWithTimeout(
  url: string,
): Promise<{ status: number; url: string; text: string }> {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const text = await res.text();
  return { status: res.status, url: res.url, text };
}

export function parseAtomXml(xml: string, fallbackId: string): AtomMetadata {
  const parsed = parseAtomXmlShared(xml, fallbackId);
  if (!parsed) {
    throw new PaperFetchError('not_found', 404, `Paper arXiv:${fallbackId} was not found.`);
  }
  return parsed;
}

export async function fetchAtomMetadata(id: string): Promise<{ xml: string; meta: AtomMetadata }> {
  const url = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`;
  let res: { status: number; url: string; text: string };
  try {
    res = await enqueueApiCall(() => fetchWithTimeout(url));
  } catch (err) {
    throw new PaperFetchError(
      'arxiv_down',
      502,
      `Could not reach arXiv metadata API (${err instanceof Error ? err.message : 'network error'}).`,
    );
  }

  if (res.status >= 500) {
    throw new PaperFetchError('arxiv_down', 502, `arXiv API returned HTTP ${res.status}.`);
  }
  if (res.status === 404 || res.status === 400) {
    throw new PaperFetchError('not_found', 404, `Paper arXiv:${id} was not found.`);
  }
  if (res.status < 200 || res.status >= 300) {
    throw new PaperFetchError('arxiv_down', 502, `Unexpected status ${res.status} from arXiv API.`);
  }

  const meta = parseAtomXml(res.text, id);
  return { xml: res.text, meta };
}

function isValidLatexmlHtml(html: string, finalUrl: string): boolean {
  if (/\/abs\//i.test(finalUrl)) return false;
  return html.includes('ltx_document') && html.includes('ltx_title');
}

export async function fetchPaperHtml(id: string): Promise<{
  html: string | null;
  source: 'arxiv-html' | 'ar5iv' | 'abstract-only';
  htmlUrl: string | null;
}> {
  const arxivHtmlUrl = `https://arxiv.org/html/${id}`;
  try {
    const res = await fetchWithTimeout(arxivHtmlUrl);
    if (res.status >= 200 && res.status < 300 && isValidLatexmlHtml(res.text, res.url)) {
      return { html: res.text, source: 'arxiv-html', htmlUrl: res.url };
    }
  } catch {
    // Fall through to ar5iv
  }

  const ar5ivUrl = `https://ar5iv.labs.arxiv.org/html/${id}`;
  try {
    const res = await fetchWithTimeout(ar5ivUrl);
    if (res.status >= 200 && res.status < 300 && isValidLatexmlHtml(res.text, res.url)) {
      return { html: res.text, source: 'ar5iv', htmlUrl: res.url };
    }
  } catch {
    // Fall through to abstract-only
  }

  return { html: null, source: 'abstract-only', htmlUrl: null };
}

export async function fetchAbsPage(id: string): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(`https://arxiv.org/abs/${id}`);
    if (res.status >= 200 && res.status < 300) {
      return res.text;
    }
  } catch {
    // Optional license fallback
  }
  return null;
}
