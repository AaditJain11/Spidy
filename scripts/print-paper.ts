import type { Block, Inline } from '../shared/types.ts';
import { getPaper } from '../server/paperService.ts';

function formatInlines(inlines: Inline[]): string {
  return inlines
    .map((item) => {
      if (item.t === 'text') return item.v;
      if (item.t === 'cite') return item.v;
      return item.tex ? `$${item.tex}$` : '[math]';
    })
    .join('');
}

function formatBlock(block: Block): string {
  if (block.kind === 'p') return formatInlines(block.inlines);
  return block.tex ? `$$ ${block.tex} $$` : '[equation]';
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let full = false;
  let refresh = false;
  let id: string | null = null;

  for (const arg of args) {
    if (arg === '--full') {
      full = true;
    } else if (arg === '--refresh') {
      refresh = true;
    } else if (!arg.startsWith('-')) {
      id = arg;
    }
  }

  if (!id) {
    console.error('Usage: npm run print-paper -- <arxiv-id-or-url> [--full] [--refresh]');
    process.exit(1);
  }

  const paper = await getPaper(id, { refresh });

  console.log(`Title:     ${paper.title}`);
  console.log(`ID:        arXiv:${paper.id}`);
  console.log(`Authors:   ${paper.authors.join(', ') || '(none)'}`);
  console.log(`Published: ${paper.published ?? '(unknown)'}`);
  console.log(`Source:    ${paper.source}`);
  console.log(`License:   ${paper.license ? `${paper.license.name}${paper.license.url ? ` (${paper.license.url})` : ''}` : '(none)'}`);
  console.log(`Abs URL:   ${paper.absUrl}`);

  if (paper.notices.length > 0) {
    console.log('\n--- Notices ---');
    for (const b of paper.notices) {
      console.log(formatBlock(b));
    }
  }

  if (paper.abstract.length > 0) {
    console.log('\n--- Abstract ---');
    for (const b of paper.abstract) {
      console.log(formatBlock(b));
    }
  }

  console.log(`\n--- Sections (${paper.sections.length}) ---`);
  for (const sec of paper.sections) {
    const indent = '  '.repeat(sec.level - 1);
    const num = sec.number ? `${sec.number} ` : '';
    console.log(`${indent}${num}${sec.heading} (${sec.blocks.length} blocks)`);
    if (full) {
      for (const b of sec.blocks) {
        console.log(`${indent}  ${formatBlock(b)}`);
      }
      console.log('');
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
