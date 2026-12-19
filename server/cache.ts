import fs from 'node:fs/promises';
import path from 'node:path';
import type { Paper, PaperSource } from '../shared/types.ts';
import { CURRENT_PARSER_VERSION } from '../shared/paperParser.ts';

export { CURRENT_PARSER_VERSION };

const CACHE_DIR = path.resolve(process.cwd(), 'cache');
const RAW_DIR = path.join(CACHE_DIR, 'raw');

export interface RawMeta {
  htmlSource: PaperSource;
  htmlUrl: string | null;
  absUrl: string;
}

async function ensureDirs(): Promise<void> {
  await fs.mkdir(RAW_DIR, { recursive: true });
}

export async function readCachedPaper(key: string): Promise<Paper | null> {
  try {
    const raw = await fs.readFile(path.join(CACHE_DIR, `${key}.json`), 'utf8');
    const parsed = JSON.parse(raw) as Paper;
    if (parsed.parserVersion !== CURRENT_PARSER_VERSION) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function writeCachedPaper(key: string, paper: Paper): Promise<void> {
  await ensureDirs();
  const target = path.join(CACHE_DIR, `${key}.json`);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(paper, null, 2), 'utf8');
  await fs.rename(tmp, target);
}

export interface RawBundle {
  atomXml: string;
  html: string | null;
  absHtml: string | null;
  meta: RawMeta;
}

export async function readRawBundle(key: string): Promise<RawBundle | null> {
  try {
    const metaStr = await fs.readFile(path.join(RAW_DIR, `${key}.meta.json`), 'utf8');
    const meta = JSON.parse(metaStr) as RawMeta;
    const atomXml = await fs.readFile(path.join(RAW_DIR, `${key}.atom.xml`), 'utf8');

    let html: string | null = null;
    if (meta.htmlSource === 'arxiv-html' || meta.htmlSource === 'ar5iv') {
      const ext = meta.htmlSource === 'arxiv-html' ? 'arxiv.html' : 'ar5iv.html';
      html = await fs.readFile(path.join(RAW_DIR, `${key}.${ext}`), 'utf8');
    }

    let absHtml: string | null = null;
    try {
      absHtml = await fs.readFile(path.join(RAW_DIR, `${key}.abs.html`), 'utf8');
    } catch {
      absHtml = null;
    }

    return { atomXml, html, absHtml, meta };
  } catch {
    return null;
  }
}

export async function writeRawBundle(key: string, bundle: RawBundle): Promise<void> {
  await ensureDirs();
  await fs.writeFile(path.join(RAW_DIR, `${key}.atom.xml`), bundle.atomXml, 'utf8');
  if (bundle.html !== null) {
    const ext = bundle.meta.htmlSource === 'arxiv-html' ? 'arxiv.html' : 'ar5iv.html';
    await fs.writeFile(path.join(RAW_DIR, `${key}.${ext}`), bundle.html, 'utf8');
  }
  if (bundle.absHtml !== null) {
    await fs.writeFile(path.join(RAW_DIR, `${key}.abs.html`), bundle.absHtml, 'utf8');
  }
  await fs.writeFile(
    path.join(RAW_DIR, `${key}.meta.json`),
    JSON.stringify(bundle.meta, null, 2),
    'utf8',
  );
}
