import React, { memo } from 'react';
import type { Block, Inline, Paper, PaperSource } from '../../shared/types.ts';

interface PaperViewProps {
  paper: Paper;
  sheetRef: React.RefObject<HTMLDivElement | null>;
  articleRef: React.RefObject<HTMLElement | null>;
}

interface WordCounter {
  n: number;
}

const LEADING_PUNCT_RE = /^([("'[{“‘]+)(.+)$/;
const TRAILING_PUNCT_RE = /^(.+?)([.,;:!?)"'\]}”’]+)$/;
const ABBREV_DOT_RE = /^(?:[A-Za-z]\.){2,}$|^(?:et|al|Fig|Eq|Sec|Ref|vs|Dr|Prof|Mr|Ms|No|Vol|pp|approx|resp|etc)\.$/i;

interface TokenPiece {
  kind: 'space' | 'punct' | 'word';
  text: string;
}

function tokenizeText(text: string): TokenPiece[] {
  const pieces: TokenPiece[] = [];
  const parts = text.split(/(\s+)/);

  for (const part of parts) {
    if (!part) continue;
    if (/^\s+$/.test(part)) {
      pieces.push({ kind: 'space', text: part });
      continue;
    }

    let core = part;
    let lead = '';
    let trail = '';

    const leadMatch = core.match(LEADING_PUNCT_RE);
    if (leadMatch) {
      lead = leadMatch[1];
      core = leadMatch[2];
    }

    if (core.length > 1 && !ABBREV_DOT_RE.test(core)) {
      const trailMatch = core.match(TRAILING_PUNCT_RE);
      if (trailMatch) {
        // Keep trailing dot on abbreviations like "i.e." or "e.g."
        if (trailMatch[2] === '.' && ABBREV_DOT_RE.test(core)) {
          // keep as-is
        } else {
          core = trailMatch[1];
          trail = trailMatch[2];
        }
      }
    }

    if (lead) pieces.push({ kind: 'punct', text: lead });
    if (core) pieces.push({ kind: 'word', text: core });
    if (trail) pieces.push({ kind: 'punct', text: trail });
  }

  return pieces;
}

function renderFormattedText(
  text: string,
  flags: { b?: true; i?: true; s?: 'sup' | 'sub' },
  keyPrefix: string,
  counter: WordCounter,
): React.ReactNode {
  const pieces = tokenizeText(text);
  const nodes = pieces.map((piece, idx) => {
    if (piece.kind !== 'word') {
      return <React.Fragment key={`${keyPrefix}-${idx}`}>{piece.text}</React.Fragment>;
    }
    const wordIdx = counter.n++;
    return (
      <span key={`${keyPrefix}-w-${wordIdx}`} className="w" data-i={wordIdx}>
        {piece.text}
      </span>
    );
  });

  let wrapped: React.ReactNode = nodes;
  if (flags.b) wrapped = <strong>{wrapped}</strong>;
  if (flags.i) wrapped = <em>{wrapped}</em>;
  if (flags.s === 'sup') wrapped = <sup>{wrapped}</sup>;
  if (flags.s === 'sub') wrapped = <sub>{wrapped}</sub>;
  return <React.Fragment key={keyPrefix}>{wrapped}</React.Fragment>;
}

/**
 * Splits a paragraph's inline runs into groups so that math runs glued to adjacent
 * non-whitespace text tokens stay together inside `<span class="math-glue">`.
 */
function renderParagraphInlines(
  inlines: Inline[],
  blockKey: string,
  counter: WordCounter,
): React.ReactNode[] {
  // Expand each inline into renderable atoms marked with boundary space info
  type Atom = {
    node: React.ReactNode;
    isMath: boolean;
    startsWithSpace: boolean;
    endsWithSpace: boolean;
  };

  const atoms: Atom[] = [];

  inlines.forEach((inl, idx) => {
    const k = `${blockKey}-${idx}`;
    if (inl.t === 'math') {
      atoms.push({
        node: (
          <span
            key={k}
            className="inline-math"
            dangerouslySetInnerHTML={{ __html: inl.mathml }}
          />
        ),
        isMath: true,
        startsWithSpace: false,
        endsWithSpace: false,
      });
      return;
    }

    if (inl.t === 'cite') {
      const wordIdx = counter.n++;
      atoms.push({
        node: (
          <span key={`${k}-c-${wordIdx}`} className="w cite" data-i={wordIdx}>
            {inl.v}
          </span>
        ),
        isMath: false,
        startsWithSpace: false,
        endsWithSpace: false,
      });
      return;
    }

    // Split text into space-separated segments so glued tokens around math can be grouped
    const segs = inl.v.split(/(\s+)/);
    segs.forEach((seg, sIdx) => {
      if (!seg) return;
      const isSpace = /^\s+$/.test(seg);
      atoms.push({
        node: renderFormattedText(seg, inl, `${k}-s${sIdx}`, counter),
        isMath: false,
        startsWithSpace: isSpace,
        endsWithSpace: isSpace,
      });
    });
  });

  // Group runs where a math atom touches non-space atoms without whitespace between them
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < atoms.length) {
    // Check if atom i starts a glued chain containing at least one math atom
    if (!atoms[i].startsWithSpace) {
      let j = i;
      let hasMath = atoms[j].isMath;
      while (j + 1 < atoms.length && !atoms[j].endsWithSpace && !atoms[j + 1].startsWithSpace) {
        j += 1;
        if (atoms[j].isMath) hasMath = true;
      }
      if (hasMath && j > i) {
        out.push(
          <span key={`${blockKey}-glue-${i}`} className="math-glue">
            {atoms.slice(i, j + 1).map((a) => a.node)}
          </span>,
        );
        i = j + 1;
        continue;
      }
    }
    out.push(atoms[i].node);
    i += 1;
  }

  return out;
}

function renderBlock(block: Block, key: string, counter: WordCounter): React.ReactNode {
  if (block.kind === 'eq') {
    return (
      <div
        key={key}
        className="paper-eq"
        dangerouslySetInnerHTML={{ __html: block.mathml }}
      />
    );
  }
  return (
    <p key={key} className="paper-p">
      {renderParagraphInlines(block.inlines, key, counter)}
    </p>
  );
}

function sourceHostname(absUrl: string): string {
  try {
    return new URL(absUrl).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

function sourceLabel(source: PaperSource, absUrl: string): string {
  switch (source) {
    case 'arxiv-html':
      return 'text from arXiv HTML';
    case 'ar5iv':
      return 'text from ar5iv';
    case 'abstract-only':
      return 'text from arXiv abstract';
    case 'web':
      return `text from ${sourceHostname(absUrl)}`;
  }
}

export const PaperView = memo(function PaperView({
  paper,
  sheetRef,
  articleRef,
}: PaperViewProps) {
  const counter: WordCounter = { n: 0 };

  return (
    <div ref={sheetRef} className="paper-sheet">
      <article ref={articleRef} className="paper-article" lang="en">
        <header className="paper-header">
          <h1 className="paper-title">{paper.title}</h1>
          {paper.authors.length > 0 ? (
            <p className="paper-authors">
              {paper.authors.map((author, idx) => (
                <React.Fragment key={`auth-${idx}`}>
                  {idx > 0 ? ', ' : null}
                  {renderFormattedText(author, {}, `auth-${idx}`, counter)}
                </React.Fragment>
              ))}
            </p>
          ) : null}
          <div className="paper-meta-line">
            <span>
              {paper.source === 'web' ? sourceHostname(paper.absUrl) : `arXiv:${paper.id}`}
            </span>
            {paper.published ? (
              <>
                <span>·</span>
                <span className="paper-date-box">{paper.published}</span>
              </>
            ) : null}
          </div>
        </header>

        {paper.notices.length > 0 ? (
          <section className="paper-notices" aria-label="Notices">
            {paper.notices.map((b, idx) => renderBlock(b, `notice-${idx}`, counter))}
          </section>
        ) : null}

        {paper.abstract.length > 0 ? (
          <section aria-label="Abstract">
            <div className="section-chip-wrap">
              <span className="section-chip level-1">Abstract</span>
            </div>
            {paper.abstract.map((b, idx) => renderBlock(b, `abs-${idx}`, counter))}
          </section>
        ) : null}

        {paper.sections.map((sec) => (
          <section key={sec.id} id={sec.id} data-sec-id={sec.id}>
            <div className="section-chip-wrap">
              <span className={`section-chip level-${sec.level}`}>
                {sec.number ? `${sec.number} ` : ''}
                {sec.heading}
              </span>
            </div>
            {sec.blocks.map((b, bIdx) => renderBlock(b, `${sec.id}-${bIdx}`, counter))}
          </section>
        ))}

        <footer className="paper-footer">
          <a href={paper.absUrl} target="_blank" rel="noreferrer">
            {paper.absUrl}
          </a>
          <span>·</span>
          <span>{sourceLabel(paper.source, paper.absUrl)}</span>
          {paper.license ? (
            <>
              <span>·</span>
              {paper.license.url ? (
                <a href={paper.license.url} target="_blank" rel="noreferrer">
                  {paper.license.name}
                </a>
              ) : (
                <span>{paper.license.name}</span>
              )}
            </>
          ) : null}
        </footer>
      </article>
    </div>
  );
});
