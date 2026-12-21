import * as cheerio from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { CURRENT_PARSER_VERSION, extractMathFromEl } from './paperParser.ts';
import type { Block, Inline, Paper, Section } from './types.ts';

const NOISE_SELECTORS = [
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'svg',
  'video',
  'audio',
  'canvas',
  'form',
  'button',
  'input',
  'select',
  'textarea',
  'nav',
  'aside',
  'footer',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="complementary"]',
  '[aria-hidden="true"]',
  '.nav',
  '.navbar',
  '.menu',
  '.sidebar',
  '.toc',
  '.table-of-contents',
  '.comments',
  '.comment-section',
  '.advertisement',
  '.ad',
  '.ads',
  '.cookie-banner',
  '.share-buttons',
  '.social-share',
  '.mw-editsection',
  '.reference',
  'sup.reference',
  '.reflist',
  '.navbox',
  '.infobox',
];

interface TextFlags {
  b?: true;
  i?: true;
  s?: 'sup' | 'sub';
}

function collectInlines(
  $: cheerio.CheerioAPI,
  nodes: AnyNode[],
  flags: TextFlags,
  out: Inline[],
): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      const collapsed = (node.data ?? '').replace(/\s+/g, ' ');
      if (collapsed.length > 0) {
        const run: Inline = { t: 'text', v: collapsed };
        if (flags.b) run.b = true;
        if (flags.i) run.i = true;
        if (flags.s) run.s = flags.s;
        out.push(run);
      }
      continue;
    }

    if (node.type !== 'tag') continue;
    const tag = node.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'svg') {
      continue;
    }
    if (tag === 'math') {
      const { mathml, tex } = extractMathFromEl($, node);
      out.push({ t: 'math', mathml, tex });
      continue;
    }
    if (tag === 'br') {
      out.push({ t: 'text', v: ' ' });
      continue;
    }

    const nextFlags: TextFlags = { ...flags };
    if (tag === 'b' || tag === 'strong') nextFlags.b = true;
    if (tag === 'i' || tag === 'em') nextFlags.i = true;
    if (tag === 'sup') nextFlags.s = 'sup';
    else if (tag === 'sub') nextFlags.s = 'sub';

    collectInlines($, node.children ?? [], nextFlags, out);
  }
}

function normalizeInlines(raw: Inline[]): Inline[] {
  const merged: Inline[] = [];
  for (const item of raw) {
    if (item.t === 'text') {
      const prev = merged[merged.length - 1];
      if (
        prev &&
        prev.t === 'text' &&
        prev.b === item.b &&
        prev.i === item.i &&
        prev.s === item.s
      ) {
        prev.v = (prev.v + item.v).replace(/\s+/g, ' ');
      } else {
        merged.push({ ...item });
      }
    } else {
      merged.push(item);
    }
  }

  while (merged.length > 0 && merged[0].t === 'text') {
    merged[0].v = merged[0].v.replace(/^\s+/, '');
    if (merged[0].v.length === 0) merged.shift();
    else break;
  }
  while (merged.length > 0 && merged[merged.length - 1].t === 'text') {
    const last = merged[merged.length - 1];
    if (last.t === 'text') {
      last.v = last.v.replace(/\s+$/, '');
      if (last.v.length === 0) merged.pop();
      else break;
    }
  }

  return merged;
}

function extractParagraph($: cheerio.CheerioAPI, el: Element): Block | null {
  const raw: Inline[] = [];
  collectInlines($, el.children ?? [], {}, raw);
  const inlines = normalizeInlines(raw);
  if (inlines.length === 0) return null;
  return { kind: 'p', inlines };
}

function pickContentRoot($: cheerio.CheerioAPI): cheerio.Cheerio<Element> {
  const candidates = [
    'article',
    'main',
    '[role="main"]',
    '.mw-parser-output',
    '.article-body',
    '.post-content',
    '.entry-content',
    '.paper-content',
    '#content',
    'body',
  ];

  let bestEl: Element | null = null;
  let bestScore = -1;

  for (const sel of candidates) {
    $(sel).each((_, el) => {
      if (el.type !== 'tag') return;
      const $el = $(el);
      const pText = $el
        .find('p')
        .map((__, p) => $(p).text().trim())
        .get()
        .join(' ');
      const linkTextLen = $el
        .find('a')
        .map((__, a) => $(a).text().trim().length)
        .get()
        .reduce((acc, n) => acc + n, 0);

      const textLen = pText.length || $el.text().replace(/\s+/g, ' ').trim().length;
      const linkDensity = textLen > 0 ? linkTextLen / textLen : 1;
      const score = textLen * (1 - Math.min(0.75, linkDensity));

      if (score > bestScore) {
        bestScore = score;
        bestEl = el;
      }
    });
  }

  if (bestEl) return $(bestEl);
  return $('body').first() as cheerio.Cheerio<Element>;
}

function cleanMetaTitle(raw: string, hostname: string): string {
  const t = raw.replace(/\s+/g, ' ').trim();
  if (!t) return hostname;
  // Strip common "Article Title | Site Name" or "Article Title - Wikipedia"
  const parts = t.split(/\s+[|\u2014\u2013-]\s+/);
  if (parts.length > 1 && parts[0].length >= 12) {
    return parts[0].trim();
  }
  return t;
}

export function parseGeneralHtml(html: string, url: string): Paper {
  const $ = cheerio.load(html);
  const parsedUrl = new URL(url);
  const hostname = parsedUrl.hostname.replace(/^www\./, '');

  // Metadata before stripping DOM
  const metaTitle =
    $('meta[name="citation_title"]').attr('content') ||
    $('meta[property="og:title"]').attr('content') ||
    $('h1').first().text() ||
    $('title').first().text();
  const title = cleanMetaTitle(metaTitle || '', hostname);

  const authorSet = new Set<string>();
  $('meta[name="citation_author"], meta[name="author"]').each((_, el) => {
    const val = $(el).attr('content')?.replace(/\s+/g, ' ').trim();
    if (val) authorSet.add(val);
  });
  if (authorSet.size === 0) {
    $('[rel="author"], .byline .author, .author-name').each((_, el) => {
      const val = $(el).text().replace(/\s+/g, ' ').trim();
      if (val && val.length < 80) authorSet.add(val);
    });
  }
  const authors = Array.from(authorSet);

  const pubRaw =
    $('meta[name="citation_publication_date"]').attr('content') ||
    $('meta[name="citation_date"]').attr('content') ||
    $('meta[property="article:published_time"]').attr('content') ||
    $('time[datetime]').first().attr('datetime') ||
    '';
  const dateMatch = pubRaw.match(/\d{4}-\d{2}-\d{2}/);
  const published = dateMatch ? dateMatch[0] : null;

  const metaAbstract = $('meta[name="citation_abstract"]').attr('content')?.replace(/\s+/g, ' ').trim();

  // Remove noisy page chrome
  for (const sel of NOISE_SELECTORS) {
    $(sel).remove();
  }

  const $root = pickContentRoot($);
  const rootEl = $root.get(0);

  const abstract: Block[] = [];
  const sections: Section[] = [];

  let currentSection: Section | null = null;
  let secCounter = 0;

  const ensureSection = (heading: string, level: 1 | 2 | 3) => {
    secCounter += 1;
    currentSection = {
      id: `sec-${secCounter}`,
      number: null,
      heading,
      level,
      blocks: [],
    };
    sections.push(currentSection);
  };

  const pushBlock = (b: Block) => {
    if (!currentSection) {
      ensureSection('Overview', 1);
    }
    currentSection!.blocks.push(b);
  };

  const walk = (el: Element): void => {
    for (const child of el.children ?? []) {
      if (child.type !== 'tag') continue;
      const tag = child.tagName.toLowerCase();

      if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
        const headingText = $(child).text().replace(/\s+/g, ' ').trim();
        if (!headingText) continue;
        if (tag === 'h1' && headingText.toLowerCase() === title.toLowerCase()) {
          continue;
        }
        const level: 1 | 2 | 3 =
          tag === 'h1' || tag === 'h2' ? 1 : tag === 'h3' ? 2 : 3;
        if (/^abstract$/i.test(headingText) && abstract.length === 0) {
          currentSection = {
            id: 'abstract-bucket',
            number: null,
            heading: 'Abstract',
            level: 1,
            blocks: abstract,
          };
          continue;
        }
        ensureSection(headingText, level);
        continue;
      }

      if (tag === 'math' && child.attribs?.display === 'block') {
        const { mathml, tex } = extractMathFromEl($, child);
        pushBlock({ kind: 'eq', mathml, tex });
        continue;
      }

      if (tag === 'p' || tag === 'blockquote' || tag === 'li') {
        // Avoid double-walking nested paragraphs inside <li>
        if (tag === 'li' && $(child).find('p').length > 0) {
          walk(child);
          continue;
        }
        const block = extractParagraph($, child);
        if (block) {
          pushBlock(block);
        }
        continue;
      }

      walk(child);
    }
  };

  if (rootEl) {
    walk(rootEl);
  }

  if (abstract.length === 0 && metaAbstract) {
    abstract.push({ kind: 'p', inlines: [{ t: 'text', v: metaAbstract }] });
  }

  // Drop empty trailing/leaf sections while keeping parent sections that precede subsections
  const cleanedSections = sections.filter((sec, idx) => {
    if (sec.blocks.length > 0) return true;
    const next = sections[idx + 1];
    return Boolean(next && next.level > sec.level);
  });

  // If the first Overview section is empty and there are other sections, drop it
  if (cleanedSections.length === 0 && abstract.length === 0) {
    const fallbackText = $root.text().replace(/\s+/g, ' ').trim();
    if (fallbackText) {
      ensureSection('Content', 1);
      cleanedSections.push({
        id: 'sec-1',
        number: null,
        heading: 'Article',
        level: 1,
        blocks: [{ kind: 'p', inlines: [{ t: 'text', v: fallbackText }] }],
      });
    }
  }

  return {
    id: url,
    title,
    authors,
    published,
    absUrl: url,
    license: null,
    source: 'web',
    notices: [],
    abstract,
    sections: cleanedSections,
    parserVersion: CURRENT_PARSER_VERSION,
  };
}
