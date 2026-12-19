import { arxivCacheKey, parseArxivId } from '../shared/arxiv.ts';
import type { Paper } from '../shared/types.ts';
import {
  fetchAbsPage,
  fetchAtomMetadata,
  fetchPaperHtml,
  PaperFetchError,
  parseAtomXml,
} from './arxivClient.ts';
import {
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

  const { xml: atomXml, meta } = await fetchAtomMetadata(id);
  const { html, source, htmlUrl } = await fetchPaperHtml(id);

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
