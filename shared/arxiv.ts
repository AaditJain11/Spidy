export interface ParsedArxivId {
  base: string;
  version: number | null;
  full: string;
}

const NEW_ID_RE = /^(\d{4}\.\d{4,5})(?:v(\d+))?$/i;
const OLD_ID_RE = /^([a-z-]+)(?:\.([a-z]{2}))?\/(\d{7})(?:v(\d+))?$/i;
const ARXIV_URL_RE =
  /^(?:https?:\/\/)?(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/(.+)$/i;

export function parseArxivId(input: string): ParsedArxivId | null {
  let raw = input.trim();
  if (!raw) return null;

  // Allow optional "arXiv:" prefix when bare
  if (/^arxiv:/i.test(raw)) {
    raw = raw.slice(6).trim();
  }

  const urlMatch = raw.match(ARXIV_URL_RE);
  if (urlMatch) {
    raw = urlMatch[1];
    // Strip query string and fragment
    raw = raw.split(/[?#]/)[0];
    // Strip trailing slashes
    raw = raw.replace(/\/+$/, '');
    // Strip trailing .pdf (common on /pdf/<id>.pdf)
    raw = raw.replace(/\.pdf$/i, '');
  } else if (/^https?:\/\//i.test(raw) || raw.includes('arxiv.org') || raw.includes('://')) {
    return null;
  }

  // Strip accidental trailing slash on bare IDs
  raw = raw.replace(/\/+$/, '');

  const newMatch = raw.match(NEW_ID_RE);
  if (newMatch) {
    const base = newMatch[1];
    const version = newMatch[2] ? parseInt(newMatch[2], 10) : null;
    if (version !== null && (!Number.isFinite(version) || version < 1)) return null;
    const full = version !== null ? `${base}v${version}` : base;
    return { base, version, full };
  }

  const oldMatch = raw.match(OLD_ID_RE);
  if (oldMatch) {
    const archive = oldMatch[1].toLowerCase();
    const subject = oldMatch[2] ? `.${oldMatch[2].toUpperCase()}` : '';
    const num = oldMatch[3];
    const version = oldMatch[4] ? parseInt(oldMatch[4], 10) : null;
    if (version !== null && (!Number.isFinite(version) || version < 1)) return null;
    const base = `${archive}${subject}/${num}`;
    const full = version !== null ? `${base}v${version}` : base;
    return { base, version, full };
  }

  return null;
}

export function arxivCacheKey(id: ParsedArxivId | string): string {
  const full = typeof id === 'string' ? id : id.full;
  return full.replace(/\//g, '_');
}

export type PaperInput =
  | { kind: 'arxiv'; parsed: ParsedArxivId }
  | { kind: 'url'; url: string };

export function parsePaperInput(input: string): PaperInput | null {
  const raw = input.trim();
  if (!raw) return null;

  const arxiv = parseArxivId(raw);
  if (arxiv) {
    return { kind: 'arxiv', parsed: arxiv };
  }

  let candidate = raw;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    // Allow bare domain paths like "distill.pub/2020/..."
    if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:[/:?#]|$)/.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return null;
    }
  }

  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname || (!u.hostname.includes('.') && u.hostname !== 'localhost')) {
      return null;
    }
    return { kind: 'url', url: u.toString() };
  } catch {
    return null;
  }
}
