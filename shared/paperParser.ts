import * as cheerio from 'cheerio';
import type { Element, AnyNode } from 'domhandler';
import type { Block, Inline, Paper, PaperLicense, PaperSource, Section } from './types.ts';

export const CURRENT_PARSER_VERSION = 2;

export interface AtomMetadata {
  title: string;
  authors: string[];
  published: string | null;
  absUrl: string;
  abstract: string;
}

export function parseAtomXml(xml: string, fallbackId: string): AtomMetadata | null {
  const $ = cheerio.load(xml, { xml: true });
  const entries = $('feed > entry');
  if (entries.length === 0) {
    return null;
  }

  const entry = entries.first();
  const entryId = entry.children('id').text().trim();
  const rawTitle = entry.children('title').text().replace(/\s+/g, ' ').trim();
  if (entryId.includes('/api/errors#') || rawTitle === 'Error') {
    return null;
  }

  const authors = entry
    .children('author')
    .map((_, el) => $(el).children('name').text().replace(/\s+/g, ' ').trim())
    .get()
    .filter(Boolean);

  const publishedRaw = entry.children('published').text().trim();
  const published = publishedRaw ? publishedRaw.slice(0, 10) : null;

  const absUrl =
    entry
      .children('link[rel="alternate"]')
      .attr('href')
      ?.trim() ||
    (entryId.startsWith('http')
      ? entryId.replace(/^http:\/\//, 'https://')
      : `https://arxiv.org/abs/${fallbackId}`);

  const abstract = entry.children('summary').text().replace(/\s+/g, ' ').trim();

  return {
    title: rawTitle || `arXiv:${fallbackId}`,
    authors,
    published,
    absUrl: absUrl.replace(/^http:\/\//, 'https://'),
    abstract,
  };
}

const MATHML_TAGS = new Set([
  'math',
  'mi',
  'mn',
  'mo',
  'ms',
  'mtext',
  'mspace',
  'mrow',
  'mfrac',
  'msqrt',
  'mroot',
  'mstyle',
  'merror',
  'mpadded',
  'mphantom',
  'mfenced',
  'menclose',
  'msub',
  'msup',
  'msubsup',
  'munder',
  'mover',
  'munderover',
  'mmultiscripts',
  'mprescripts',
  'none',
  'mtable',
  'mtr',
  'mtd',
  'mlabeledtr',
]);

const MATHML_ATTRS = new Set([
  'mathvariant',
  'mathsize',
  'mathcolor',
  'mathbackground',
  'display',
  'stretchy',
  'symmetric',
  'maxsize',
  'minsize',
  'largeop',
  'movablelimits',
  'accent',
  'lspace',
  'rspace',
  'form',
  'fence',
  'separator',
  'linethickness',
  'numalign',
  'denomalign',
  'bevelled',
  'subscriptshift',
  'superscriptshift',
  'accentunder',
  'columnalign',
  'rowalign',
  'columnspacing',
  'rowspacing',
  'columnlines',
  'rowlines',
  'frame',
  'framespacing',
  'equalrows',
  'equalcolumns',
  'rowspan',
  'columnspan',
  'width',
  'height',
  'depth',
  'open',
  'close',
  'separators',
  'notation',
  'dir',
  'xmlns',
]);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeMathNode(node: AnyNode): string {
  if (node.type === 'text') {
    return escapeHtml(node.data ?? '');
  }
  if (node.type !== 'tag') {
    return '';
  }

  const tag = node.tagName.toLowerCase();
  if (tag === 'annotation' || tag === 'annotation-xml') {
    return '';
  }
  if (tag === 'semantics') {
    return (node.children ?? []).map(sanitizeMathNode).join('');
  }
  if (!MATHML_TAGS.has(tag)) {
    return (node.children ?? []).map(sanitizeMathNode).join('');
  }

  const attrs: string[] = [];
  if (node.attribs) {
    for (const [k, v] of Object.entries(node.attribs)) {
      const lk = k.toLowerCase();
      if (MATHML_ATTRS.has(lk) && typeof v === 'string') {
        attrs.push(`${lk}="${escapeHtml(v)}"`);
      }
    }
  }

  const attrStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';
  const inner = (node.children ?? []).map(sanitizeMathNode).join('');
  return `<${tag}${attrStr}>${inner}</${tag}>`;
}

export function extractMathFromEl(
  $: cheerio.CheerioAPI,
  el: Element,
): { mathml: string; tex: string; innerHtml: string } {
  const $el = $(el);
  let tex = ($el.attr('alttext') ?? '').trim();
  if (!tex) {
    tex = $el.find('annotation[encoding="application/x-tex"]').first().text().trim();
  }

  const attrs: string[] = ['xmlns="http://www.w3.org/1998/Math/MathML"'];
  const displayAttr = el.attribs?.display;
  if (displayAttr === 'block' || displayAttr === 'inline') {
    attrs.push(`display="${displayAttr}"`);
  }
  if (el.attribs) {
    for (const [k, v] of Object.entries(el.attribs)) {
      const lk = k.toLowerCase();
      if (lk !== 'xmlns' && lk !== 'display' && MATHML_ATTRS.has(lk) && typeof v === 'string') {
        attrs.push(`${lk}="${escapeHtml(v)}"`);
      }
    }
  }

  const innerHtml = (el.children ?? []).map(sanitizeMathNode).join('');
  const mathml = `<math ${attrs.join(' ')}>${innerHtml}</math>`;
  return { mathml, tex, innerHtml };
}

interface TextFlags {
  b?: true;
  i?: true;
  s?: 'sup' | 'sub';
}

function hasClass(el: Element, cls: string): boolean {
  const c = el.attribs?.class;
  if (!c) return false;
  return c.split(/\s+/).includes(cls);
}

function hasAnyClass(el: Element, classes: string[]): boolean {
  const c = el.attribs?.class;
  if (!c) return false;
  const set = new Set(c.split(/\s+/));
  return classes.some((cls) => set.has(cls));
}

const SKIP_INLINE_CLASSES = [
  'ltx_note',
  'ltx_footnote',
  'ltx_ERROR',
  'ltx_figure',
  'ltx_table',
  'ltx_float',
  'ltx_pagination',
];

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

    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') {
      continue;
    }
    if (hasAnyClass(node, SKIP_INLINE_CLASSES)) {
      continue;
    }

    if (tag === 'math') {
      const { mathml, tex } = extractMathFromEl($, node);
      out.push({ t: 'math', mathml, tex });
      continue;
    }

    if (hasClass(node, 'ltx_cite')) {
      const citeText = $(node).text().replace(/\s+/g, ' ').trim();
      if (citeText) {
        out.push({ t: 'cite', v: citeText });
      }
      continue;
    }

    if (tag === 'br') {
      out.push({ t: 'text', v: ' ' });
      continue;
    }

    const nextFlags: TextFlags = { ...flags };
    if (
      tag === 'b' ||
      tag === 'strong' ||
      hasClass(node, 'ltx_font_bold') ||
      hasClass(node, 'ltx_runin')
    ) {
      nextFlags.b = true;
    }
    if (
      tag === 'i' ||
      tag === 'em' ||
      hasClass(node, 'ltx_font_italic') ||
      hasClass(node, 'ltx_font_slanted')
    ) {
      nextFlags.i = true;
    }
    if (tag === 'sup') {
      nextFlags.s = 'sup';
    } else if (tag === 'sub') {
      nextFlags.s = 'sub';
    }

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
    if (merged[0].v.length === 0) {
      merged.shift();
    } else {
      break;
    }
  }
  while (merged.length > 0 && merged[merged.length - 1].t === 'text') {
    const last = merged[merged.length - 1];
    if (last.t === 'text') {
      last.v = last.v.replace(/\s+$/, '');
      if (last.v.length === 0) {
        merged.pop();
      } else {
        break;
      }
    }
  }

  return merged;
}

function parseParagraph($: cheerio.CheerioAPI, el: Element, boldPrefix?: string): Block | null {
  const raw: Inline[] = [];
  if (boldPrefix) {
    raw.push({ t: 'text', v: boldPrefix.trim() + ' ', b: true });
  }
  collectInlines($, el.children ?? [], {}, raw);
  const inlines = normalizeInlines(raw);
  if (inlines.length === 0) return null;
  return { kind: 'p', inlines };
}

function parseEquationRow($: cheerio.CheerioAPI, rowEl: Element): Block | null {
  const $row = $(rowEl);
  const mathEls: Element[] = [];
  $row.find('math').each((_, m) => {
    if ($(m).closest('.ltx_eqn_eqno, .ltx_tag_equation').length > 0) return;
    mathEls.push(m);
  });

  if (mathEls.length === 0) return null;

  if (mathEls.length === 1) {
    const { innerHtml, tex } = extractMathFromEl($, mathEls[0]);
    const mathml = `<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">${innerHtml}</math>`;
    return { kind: 'eq', mathml, tex };
  }

  const innerParts: string[] = [];
  const texParts: string[] = [];
  for (const m of mathEls) {
    const { innerHtml, tex } = extractMathFromEl($, m);
    if (innerHtml.trim()) innerParts.push(innerHtml);
    if (tex) texParts.push(tex);
  }
  if (innerParts.length === 0) return null;
  const mathml = `<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mrow>${innerParts.join('')}</mrow></math>`;
  return { kind: 'eq', mathml, tex: texParts.join(' ') };
}

function parseEquationContainer($: cheerio.CheerioAPI, el: Element): Block[] {
  const $el = $(el);
  const rows = $el.find('tr.ltx_equation').get();
  if (rows.length > 0) {
    const out: Block[] = [];
    for (const row of rows) {
      const b = parseEquationRow($, row);
      if (b) out.push(b);
    }
    return out;
  }
  const single = parseEquationRow($, el);
  return single ? [single] : [];
}

const DROP_BLOCK_CLASSES = [
  'ltx_figure',
  'ltx_table',
  'ltx_tabular',
  'ltx_float',
  'ltx_note',
  'ltx_footnote',
  'ltx_bibliography',
  'ltx_biblist',
  'ltx_ERROR',
  'ltx_page_navbar',
  'ltx_page_header',
  'ltx_page_footer',
  'ltx_TOC',
  'ltx_pagination',
];

function extractBlocksFromContainer(
  $: cheerio.CheerioAPI,
  container: Element,
  pendingRunin?: { text: string | null },
): Block[] {
  const blocks: Block[] = [];
  const state = pendingRunin ?? { text: null };

  for (const child of container.children ?? []) {
    if (child.type !== 'tag') continue;
    const tag = child.tagName.toLowerCase();
    if (tag === 'nav' || tag === 'script' || tag === 'style' || tag === 'figure' || tag === 'noscript') {
      continue;
    }
    if (hasAnyClass(child, DROP_BLOCK_CLASSES)) {
      continue;
    }

    if (
      tag === 'section' &&
      (hasClass(child, 'ltx_section') ||
        hasClass(child, 'ltx_subsection') ||
        hasClass(child, 'ltx_subsubsection') ||
        hasClass(child, 'ltx_appendix'))
    ) {
      continue;
    }

    if (
      tag === 'section' &&
      (hasClass(child, 'ltx_paragraph') || hasClass(child, 'ltx_subparagraph'))
    ) {
      const titleEl = $(child)
        .children('.ltx_title_paragraph, .ltx_title_subparagraph, .ltx_title')
        .first();
      const titleText = titleEl.text().replace(/\s+/g, ' ').trim();
      const localState = { text: titleText || null };
      blocks.push(...extractBlocksFromContainer($, child, localState));
      continue;
    }

    if (hasClass(child, 'ltx_theorem') || hasClass(child, 'ltx_proof')) {
      const titleEl = $(child)
        .children('.ltx_title_theorem, .ltx_title_proof, .ltx_title')
        .first();
      const titleText = titleEl.text().replace(/\s+/g, ' ').trim();
      const localState = { text: titleText || null };
      blocks.push(...extractBlocksFromContainer($, child, localState));
      continue;
    }

    if (hasClass(child, 'ltx_title')) {
      continue;
    }

    if (hasClass(child, 'ltx_equationgroup') || hasClass(child, 'ltx_equation')) {
      blocks.push(...parseEquationContainer($, child));
      continue;
    }

    if (tag === 'p' || hasClass(child, 'ltx_p')) {
      const b = parseParagraph($, child, state.text ?? undefined);
      if (b) {
        state.text = null;
        blocks.push(b);
      }
      continue;
    }

    if (tag === 'li' && hasClass(child, 'ltx_item')) {
      const tagText = $(child).children('.ltx_tag_item').first().text().replace(/\s+/g, ' ').trim();
      const nestedBlocks = extractBlocksFromContainer($, child, {
        text: tagText && tagText !== '•' ? tagText : state.text,
      });
      if (nestedBlocks.length > 0) {
        state.text = null;
        blocks.push(...nestedBlocks);
      }
      continue;
    }

    blocks.push(...extractBlocksFromContainer($, child, state));
  }

  return blocks;
}

function parseSectionHeading(
  $: cheerio.CheerioAPI,
  secEl: Element,
): { number: string | null; heading: string } {
  const $title = $(secEl).children('.ltx_title').first();
  if ($title.length === 0) {
    return { number: null, heading: 'Untitled' };
  }

  const $clone = $title.clone();
  const $tag = $clone.find('.ltx_tag').first();
  let num: string | null = null;
  if ($tag.length > 0) {
    num = $tag.text().replace(/\s+/g, ' ').trim() || null;
    $tag.remove();
  }
  const heading = $clone.text().replace(/\s+/g, ' ').trim() || 'Untitled';
  return { number: num, heading };
}

function collectSections(
  $: cheerio.CheerioAPI,
  root: Element,
  out: Section[],
  counter: { n: number },
): void {
  const $root = $(root);
  $root.children('section').each((_, el) => {
    if (hasAnyClass(el, DROP_BLOCK_CLASSES)) return;

    let level: 1 | 2 | 3 | null = null;
    if (hasClass(el, 'ltx_section') || hasClass(el, 'ltx_appendix')) {
      level = 1;
    } else if (hasClass(el, 'ltx_subsection')) {
      level = 2;
    } else if (hasClass(el, 'ltx_subsubsection')) {
      level = 3;
    }

    if (level === null) {
      collectSections($, el, out, counter);
      return;
    }

    counter.n += 1;
    const id = el.attribs?.id || `sec-${counter.n}`;
    const { number, heading } = parseSectionHeading($, el);
    const blocks = extractBlocksFromContainer($, el);
    out.push({ id, number, heading, level, blocks });

    collectSections($, el, out, counter);
  });
}

export function mapLicenseUrl(url: string | null, rawText: string | null): PaperLicense | null {
  const cleanUrl = url?.trim() || null;
  let cleanText = rawText?.replace(/\s+/g, ' ').trim() || '';
  cleanText = cleanText.replace(/^License:\s*/i, '').trim();

  if (cleanUrl) {
    const ccMatch = cleanUrl.match(/creativecommons\.org\/licenses\/([a-z-]+)\/([0-9.]+)/i);
    if (ccMatch) {
      return {
        name: `CC ${ccMatch[1].toUpperCase()} ${ccMatch[2]}`,
        url: cleanUrl,
      };
    }
    if (/creativecommons\.org\/publicdomain\/zero\/([0-9.]+)/i.test(cleanUrl)) {
      const m = cleanUrl.match(/zero\/([0-9.]+)/i);
      return { name: `CC0 ${m?.[1] ?? '1.0'}`, url: cleanUrl };
    }
    if (/arxiv\.org\/licenses\/nonexclusive-distrib/i.test(cleanUrl)) {
      return { name: 'arXiv non-exclusive', url: cleanUrl };
    }
    if (/arxiv\.org\/licenses\/assumed/i.test(cleanUrl)) {
      return { name: 'arXiv assumed', url: cleanUrl };
    }
  }

  if (/arXiv\.org perpetual non-exclusive license/i.test(cleanText)) {
    return { name: 'arXiv non-exclusive', url: cleanUrl };
  }

  if (cleanText) {
    return { name: cleanText, url: cleanUrl };
  }
  return null;
}

export function extractLicense(
  html: string | null,
  absHtml: string | null,
): PaperLicense | null {
  let htmlLicense: PaperLicense | null = null;
  if (html) {
    const $ = cheerio.load(html);
    const $licTr = $('#license-tr');
    if ($licTr.length > 0) {
      const $a = $licTr.find('a').first();
      const href = $a.attr('href') ?? null;
      const text = ($a.length > 0 ? $a.text() : $licTr.text()) || null;
      htmlLicense = mapLicenseUrl(href, text);
      if (htmlLicense?.url) return htmlLicense;
    }
  }

  if (absHtml) {
    const $ = cheerio.load(absHtml);
    const $a = $('.abs-license a').first();
    if ($a.length > 0) {
      const href = $a.attr('href') ?? null;
      const text = $a.text() || null;
      const mapped = mapLicenseUrl(href, text);
      if (mapped) return mapped;
    }
  }

  return htmlLicense;
}

export function parsePaper(options: {
  id: string;
  meta: AtomMetadata;
  html: string | null;
  absHtml: string | null;
  source: PaperSource;
}): Paper {
  const { id, meta, html, absHtml, source } = options;
  const license = extractLicense(html, absHtml);

  if (!html || source === 'abstract-only') {
    return {
      id,
      title: meta.title,
      authors: meta.authors,
      published: meta.published,
      absUrl: meta.absUrl,
      license,
      source: 'abstract-only',
      notices: [
        {
          kind: 'p',
          inlines: [
            {
              t: 'text',
              v: 'Full HTML text is not available for this paper on arXiv or ar5iv. Showing the abstract only.',
              i: true,
            },
          ],
        },
      ],
      abstract: meta.abstract
        ? [{ kind: 'p', inlines: [{ t: 'text', v: meta.abstract }] }]
        : [],
      sections: [],
      parserVersion: CURRENT_PARSER_VERSION,
    };
  }

  const $ = cheerio.load(html);
  const $doc = $('.ltx_document').first();
  const docEl = $doc.get(0);

  const rawDocTitle = $doc.find('.ltx_title_document').first().text().replace(/\s+/g, ' ').trim();
  const title = rawDocTitle || meta.title;

  let authors = meta.authors;
  if (authors.length === 0) {
    authors = $doc
      .find('.ltx_authors .ltx_personname')
      .map((_, el) => {
        const $c = $(el).clone();
        $c.find('.ltx_note, .ltx_contact').remove();
        return $c.text().replace(/\s+/g, ' ').trim();
      })
      .get()
      .filter(Boolean);
  }

  const notices: Block[] = [];
  $doc
    .find('.ltx_dates, .ltx_note_frontmatter, .ltx_classification, .ltx_keywords')
    .each((_, el) => {
      if ($(el).closest('section').length > 0) return;
      const $clone = $(el).clone();
      $clone.find('.ltx_note_mark, .ltx_note_type, .ltx_tag_note').remove();
      const contentEl = $clone.find('.ltx_note_content').first();
      const targetEl = contentEl.length > 0 ? contentEl.get(0)! : $clone.get(0)!;
      const block = parseParagraph($, targetEl);
      if (block) {
        notices.push(block);
      }
    });

  const abstract: Block[] = [];
  const $abs = $doc.find('.ltx_abstract').first();
  const absEl = $abs.get(0);
  if (absEl) {
    abstract.push(...extractBlocksFromContainer($, absEl));
  } else if (meta.abstract) {
    abstract.push({ kind: 'p', inlines: [{ t: 'text', v: meta.abstract }] });
  }

  const sections: Section[] = [];
  if (docEl) {
    collectSections($, docEl, sections, { n: 0 });
  }

  return {
    id,
    title,
    authors,
    published: meta.published,
    absUrl: meta.absUrl,
    license,
    source,
    notices,
    abstract,
    sections,
    parserVersion: CURRENT_PARSER_VERSION,
  };
}
