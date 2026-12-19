# Paper Crawler

Paste an arXiv link, open the paper as a clean LaTeX-styled reading sheet, and let a procedural spider crawl across the text—marking up words, key results, and the main model name as it walks.

## Features

- **Clean LaTeX Typography**: Typeset in Latin Modern Roman and Latin Modern Math (`font-display: block`) on an oatmeal reading desk with section chips, inline/display MathML, italic citations, and non-breaking math glue.
- **Procedural Cellar Spider**: Driven by a critically damped spring, 8 two-segment legs with 2-bone IK and outward pole constraints, alternating tetrapod gait, emergency steps, lagged silk thread, and live side-panel preview.
- **Deterministic Word Markup**:
  - Colored boxes, cyan sweeps, bold strokes, orange, magenta, green, and pink highlights seeded deterministically by the arXiv ID.
  - Zero text reflow for normal marks (padding reserved upfront + scale-in underlay animations).
  - Automatic **key-result** detection (`28.4 BLEU`, `3.5 days`, `92%`, `3.2x`, etc.) and **model-name** pop-in highlight (e.g., `Transformer`).
- **Auto Crawl & Controls**: Block-by-block, band-by-band hands-free crawling with smooth camera panning, edge scrolling, clean distraction-free mode, and an FPS HUD.
- **Smart arXiv Backend & Cache**: Fetches metadata from the arXiv Atom API (rate-limited at ≥ 3 s), full HTML from `arxiv.org/html` with `ar5iv` and abstract-only fallbacks, sanitizes MathML via tag/attribute allowlists, and caches raw upstream responses + parsed JSON on disk.

## Prerequisites

- **Node.js 20+** (tested on Node 24) and **npm**

## Getting Started

```bash
git clone https://github.com/AaditJain11/paper-crawler.git
cd paper-crawler
npm install
npm run dev
```

This starts both services concurrently:
- **Web app**: http://localhost:5173 (Vite + React + TypeScript)
- **API server**: http://127.0.0.1:8787 (Express + TypeScript, proxied under `/api`)

## How to Use

1. **Open a paper**: Paste any arXiv URL (`abs`, `pdf`, or `html`, with or without version) or bare ID (e.g., `1706.03762`, `2401.01234v3`, `hep-th/9901001`, `math.AG/0601001v2`), or click **Try 1706.03762**.
2. **Guide the spider**: Move your cursor over the paper—the spider follows smoothly and annotates meaningful words under its leg span once it starts moving. Near the top or bottom 15% of the viewport, the page scrolls automatically.
3. **Adjust settings**: Use the right side panel to tune **Speed** (`0–100`), **Highlight density** (`10%–90%`), or **Clear marks**. Settings and panel state persist in `localStorage`.
4. **Slow-motion debug**: Append `&timescale=0.25` to the paper URL to slow down the simulation.

### Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Pause or resume spider following |
| `A` | Toggle **Auto crawl** (moving the mouse > 2 px hands control back) |
| `C` | Toggle **Clean mode** (hides toolbar, side panel, scrollbar, and cursor; `Esc` exits) |
| `H` | Hide or show the right side panel |
| `F` | Toggle the top-left **FPS / frame-time HUD** |

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start API (`tsx watch`) and Vite dev server concurrently |
| `npm run build` | Run TypeScript typecheck and build production bundle to `dist/` |
| `npm run typecheck` | Run `tsc --noEmit` across client, server, shared, and scripts |
| `npm run print-paper -- <id> [--full] [--refresh]` | Fetch/parse a paper and print its metadata and sections in the terminal |

## Project Structure

```text
server/        Express API, arXiv Atom/HTML client, LaTeXML parser, disk cache
shared/        Shared Paper types and parseArxivId() utility
src/
  paper/       Paper sheet renderer (word spans), toolbar, and side panel
  spider/      Procedural spider physics, 2-bone IK, gait, and side-panel preview
  marks/       Word analysis, deterministic FNV-1a/murmur3 marking, 64 px spatial grid
  stage/       Single rAF loop, edge scrolling, and block-by-block AutoCrawler
scripts/       CLI tool (print-paper)
public/fonts/  Latin Modern Roman 10 & Latin Modern Math OpenType fonts
```

## API Endpoints

- `GET /api/health` → `{ "ok": true }`
- `GET /api/paper/:id` → Parsed `Paper` JSON (`?refresh=1` forces an upstream re-fetch)

## Fonts & License

The OpenType fonts in `public/fonts/` are from **Latin Modern** (`fonts/lm`) and **Latin Modern Math** (`fonts/lm-math`) on CTAN under the **GUST Font License**. See [public/fonts/README.md](public/fonts/README.md) for details.
