# Spidy

An interactive arXiv paper reader (formerly `paper-crawler`) built with **React**, **TypeScript**, **HTML5 Canvas**, and **Cheerio**, available both as a **serverless Chrome Extension (Manifest V3)** and a **local web application**.

Paste an arXiv link (or launch directly from any arXiv tab), and Spidy typesets the paper in Latin Modern Roman and Latin Modern Math while an 8-legged procedural cellar spider crawls across the page—annotating meaningful words, key metrics, and the primary model name in real time at 60 fps.

---

## Architecture

Spidy shares a single parsing and rendering core across two runtimes:

```text
                       ┌─────────────────────────────┐
                       │    shared/arxiv.ts          │
                       │    shared/paperParser.ts    │
                       │    (Cheerio + MathML AST)   │
                       └──────────────┬──────────────┘
                                      │
          ┌───────────────────────────┴───────────────────────────┐
          ▼                                                       ▼
┌───────────────────────────┐                         ┌───────────────────────────┐
│   Chrome Extension (MV3)  │                         │   Local Web App           │
│                           │                         │                           │
│ • background.js (SW)      │                         │ • Express API (:8787)     │
│ • arxiv-button.js         │                         │ • Disk + raw cache        │
│ • Direct browser fetch    │                         │ • Vite dev proxy (:5173)  │
│ • IndexedDB cache         │                         │                           │
└─────────────┬─────────────┘                         └─────────────┬─────────────┘
              │                                                     │
              └───────────────────────────┬─────────────────────────┘
                                          ▼
                       ┌─────────────────────────────────────┐
                       │  React + Canvas Stage (src/)        │
                       │  • PaperView (per-word .w spans)    │
                       │  • Spider (spring + 2-bone IK)      │
                       │  • MarksEngine (64px spatial grid)  │
                       │  • StageController (single rAF)     │
                       └─────────────────────────────────────┘
```

### Supported Paper Sources & Scope

Currently, **Spidy supports arXiv only** (`arxiv.org/abs/*`, `/pdf/*`, `/html/*`, and bare new/old IDs such as `1706.03762`, `2401.01234v3`, `hep-th/9901001`, `math.AG/0601001v2`).

Why arXiv-only today:
- Metadata comes from the **arXiv Atom API** (`export.arxiv.org/api/query`), serialized with a ≥ 3 s gap per arXiv's guidelines.
- Full-text structure, math, and citations are extracted from **LaTeXML HTML** (`arxiv.org/html/<id>` with fallback to `ar5iv.labs.arxiv.org/html/<id>`), falling back to **abstract-only** when HTML is unavailable.
- All `<math>` nodes are reconstructed through a strict MathML presentation tag/attribute allowlist (`shared/paperParser.ts`), stripping scripts, annotations, and unsafe attributes while preserving the raw TeX string.

---

## Technical Internals

### 1. Procedural Spider (`src/spider/Spider.ts`)
- **Scale**: Derived dynamically from the paper's computed line height `lh`: base unit `L = 0.85 * lh`, leg reach `R = 3.5 * L`, thigh `0.70 * R`, shin `0.66 * R`.
- **Body Motion**:
  1. Exponential low-pass input filter (`τ = lerp(0.12, 0.035, speed)` s) removes hand tremor.
  2. Critically damped spring (`ω = lerp(3.2, 11, speed)` rad/s, `a = ω²(target - p) - 2ωv`) integrated via semi-implicit Euler with substeps `≤ 1/120 s` and velocity clamped to `lerp(380, 1300, speed)` px/s.
  3. Dead zone (`dist < 0.75 px` & `v < 6 px/s`) and exponential heading alignment (`rate = lerp(5, 13, clamp(v / 420))` rad/s).
- **2-Bone Analytic IK & Tetrapod Gait**:
  - 8 legs arranged in two alternating tetrapod groups (`L1 L3 R2 R4` and `L2 L4 R1 R3`).
  - Law-of-cosines elbow solver selects the knee solution with maximum dot product against each leg's world-rotated pole direction so knees always point outward.
  - Swing trajectories use smoothstep interpolation, an outward radial arc (`0.09 R * sin(πt)`), screen-upward lift (`0.05 R * sin(πt)`), velocity lead, and `mulberry32` seeded step jitter.
  - Emergency step triggers immediately whenever any planted foot exceeds `98.5%` of full leg reach.
- **Rendering Stack (Back to Front)**: Silk thread with `0.3 s` lagged top anchor → teal knee web lines → legs → joint dots → pedipalps → gradient abdomen + screen-fixed top-left glossy radial highlight → cephalothorax.

### 2. Deterministic Marks Engine (`src/marks/MarksEngine.ts`, `src/marks/wordAnalysis.ts`)
- **Zero-Reflow Layout**: Every body, author, and notice word is rendered as `<span class="w" data-i="N">` with pre-allocated horizontal padding (`padding: 1px 3px; margin: 0 -3px`) and `-webkit-text-stroke` for bold marks.
- **Spatial Hash Grid**: Word bounding boxes are measured once on layout changes into `64 × 64 px` cells; per-frame reach queries test only cells overlapping the spider's `4.025 lh × 2.3 lh` ellipse.
- **Deterministic PRNG**: Decisions use `FNV-1a(paperId)` combined with a Murmur3-style 32-bit finalizer (`rand01(seed, wordIndex, salt)`), so reopening the same paper reproduces identical annotations.
- **Special Detectors**:
  - **Key Results**: Matches attached metrics (`92%`, `3.2x`) and adjacent number+metric pairs (`28.4 BLEU`, `3.5 days`, `8 GPUs`) regardless of density.
  - **Model Name**: Scores title tokens (6 pts before `:`, 2 pts otherwise) and text introductions (`we propose / introduce / present ...`, `called / named / dubbed X`). On first contact, expands to `1.6em` green marker, re-measures *only* its own paragraph, and shifts downstream cached word coordinates in memory by `Δy`.

### 3. Stage Loop, Camera & Auto Crawl (`src/stage/StageController.ts`, `src/stage/AutoCrawler.ts`)
- **Zero Per-Frame DOM Reads**: Viewport bounds, sheet offsets, and line height are cached via `ResizeObserver` and `document.fonts.ready`; `scrollTop` is tracked via events and `devicePixelRatio`-snapped writes.
- **Auto Crawl (`A`)**: Sweeps block-by-block in `2.8 lh` bands with organic waypoint drift, curved return sweeps (`1.3×` speed), limited-turn-rate virtual walker steering, and an eased camera (`τ = 0.25 s`, ±10% dead band around 45% viewport height).

---

## Install as a Chrome Extension (Recommended)

No server required—the extension fetches and caches papers directly in Chrome.

```bash
git clone https://github.com/AaditJain11/Spidy.git
cd Spidy
npm install
npm run build:ext
```

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the generated `dist-ext/` folder.

### Extension Usage
- **On any arXiv page** (`/abs/`, `/pdf/`, `/html/`): Click the floating **Crawl with Spidy** button in the bottom-right corner, or click the **Spidy** icon in Chrome's toolbar.
- **From Chrome's address bar**: Type `spidy ` + an arXiv ID or URL (e.g. `spidy 1706.03762`) and press `Enter`.

---

## Run Locally as a Web App

Requires **Node.js 20+**.

```bash
npm install
npm run dev
```

- **Web App**: `http://localhost:5173` (Vite, `strictPort: true`)
- **API Server**: `http://127.0.0.1:8787` (Express + `tsx watch`, proxied under `/api`)
  - `GET /api/health` → `{ "ok": true }`
  - `GET /api/paper/:id` → Parsed `Paper` JSON (`?refresh=1` bypasses cache)

### NPM Scripts

| Script | Description |
| :--- | :--- |
| `npm run dev` | Start Express API and Vite dev server concurrently |
| `npm run build` | Typecheck and build web app into `dist/` |
| `npm run build:ext` | Typecheck and build Chrome Extension (MV3) into `dist-ext/` |
| `npm run typecheck` | Run `tsc --noEmit` across all workspaces |
| `npm run print-paper -- <id> [--full] [--refresh]` | Fetch/parse a paper and print its sections in the terminal |

---

## Controls & Keyboard Shortcuts

| Control | Action |
| :--- | :--- |
| Mouse over paper | Spider follows cursor; top/bottom 15% edge-scrolls (yields 450 ms after wheel) |
| `Space` | Pause or resume spider following |
| `A` | Toggle hands-free **Auto crawl** (moving mouse > 2 px resumes manual control) |
| `S` | **Hide / show spider** over the paper for unobstructed reading |
| `C` | Toggle **Clean mode** (hides toolbar, side panel, scrollbar, and cursor; `Esc` exits) |
| `H` | Slide the right side panel open/closed (`420 ms ease-out`) |
| `F` | Toggle the top-left **FPS / frame-time HUD** |
| `&timescale=0.25` | Append to URL to run physics and gait in slow motion |

Side panel controls (**Speed**, **Highlight density**, **Hide spider**, and **Clear marks**) persist in `localStorage`.

---

## Repository Layout

```text
extension/
  manifest.json        Chrome MV3 manifest (omnibox, activeTab, host_permissions)
  icons/               16x16, 48x48, 128x128 PNG icons
server/                Express API, rate-limited arXiv client, disk + raw cache
shared/                arXiv ID parser, Paper types, Cheerio LaTeXML/MathML parser
src/
  ext/                 Chrome service worker, arXiv page button, IndexedDB loader
  paper/               Paper sheet renderer, toolbar, side panel
  spider/              Procedural spider physics, 2-bone IK, gait, side-panel preview
  marks/               Word analyzer, deterministic mark engine, 64 px spatial grid
  stage/               rAF stage controller, edge scroll, AutoCrawler
scripts/               print-paper CLI and build-ext packager
public/fonts/          Latin Modern Roman 10 & Latin Modern Math (GUST Font License)
```
