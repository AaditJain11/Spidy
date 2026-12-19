export const FILLER_WORDS = new Set([
  // Articles
  'a', 'an', 'the',
  // Prepositions
  'in', 'on', 'at', 'to', 'for', 'of', 'by', 'with', 'from', 'into', 'onto', 'upon',
  'over', 'under', 'above', 'below', 'between', 'among', 'through', 'during', 'before',
  'after', 'since', 'until', 'till', 'against', 'across', 'along', 'around', 'behind',
  'beside', 'besides', 'beyond', 'near', 'off', 'out', 'per', 'via', 'within', 'without',
  'about', 'toward', 'towards', 'as', 'than', 'like',
  // Conjunctions
  'and', 'or', 'but', 'nor', 'yet', 'so', 'although', 'though', 'because', 'unless',
  'while', 'whereas', 'if', 'whether', 'that', 'both', 'either', 'neither',
  // Pronouns / determiners
  'i', 'we', 'you', 'he', 'she', 'it', 'they', 'me', 'us', 'him', 'her', 'them',
  'my', 'our', 'your', 'his', 'its', 'their', 'mine', 'ours', 'yours', 'theirs',
  'this', 'these', 'those', 'who', 'whom', 'whose', 'which', 'what', 'each', 'every',
  'all', 'some', 'any', 'no', 'none', 'many', 'much', 'more', 'most', 'few', 'several',
  'other', 'another', 'such', 'same', 'own',
  // Helper / modal / common verbs
  'be', 'is', 'am', 'are', 'was', 'were', 'been', 'being',
  'have', 'has', 'had', 'having', 'do', 'does', 'did', 'doing', 'done',
  'can', 'could', 'will', 'would', 'shall', 'should', 'may', 'might', 'must', 'need',
  // Connectors / adverbs / academic filler
  'also', 'too', 'very', 'just', 'only', 'even', 'still', 'already', 'not', 'here',
  'there', 'then', 'now', 'when', 'where', 'why', 'how', 'however', 'thus', 'therefore',
  'hence', 'moreover', 'furthermore', 'nevertheless', 'nonetheless', 'instead',
  'otherwise', 'meanwhile', 'consequently', 'accordingly', 'specifically', 'namely',
  'particularly', 'especially', 'generally', 'usually', 'typically', 'often',
  'sometimes', 'always', 'never', 'well', 'first', 'second', 'third', 'finally',
  'e.g.', 'e.g', 'i.e.', 'i.e', 'et', 'al.', 'al', 'etc.', 'etc', 'vs.', 'vs',
  'fig.', 'eq.', 'sec.',
]);

const IGNORE_MODEL_WORDS = new Set([
  'We', 'The', 'A', 'An', 'In', 'On', 'For', 'To', 'Of', 'And', 'Or', 'But', 'As', 'By',
  'With', 'From', 'This', 'That', 'These', 'Those', 'Here', 'There', 'It', 'Its', 'Our',
  'Their', 'Section', 'Figure', 'Table', 'Equation', 'Appendix', 'Algorithm', 'Theorem',
  'Lemma', 'Proof', 'Corollary', 'Proposition', 'Model', 'Method', 'Architecture',
  'System', 'Network', 'Framework', 'Paper', 'Work', 'Results', 'Experiment',
  'Experiments', 'Evaluation', 'Training', 'Introduction', 'Conclusion', 'Abstract',
  'Related', 'Background', 'Discussion', 'Acknowledgments', 'References',
  'English', 'German', 'French', 'WMT', 'BLEU', 'GPU', 'GPUs', 'CPU', 'CPUs', 'TPU', 'TPUs',
]);

export function fnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function rand01(seed: number, wordIndex: number, salt: number): number {
  let h = seed ^ Math.imul(wordIndex + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

export function isMeaningfulWord(text: string, isCite: boolean): boolean {
  if (isCite) return false;
  if (!/[\p{L}\p{N}]/u.test(text)) return false;
  // Not a lone letter
  if (text.length === 1 && /\p{L}/u.test(text)) return false;
  const lower = text.toLowerCase();
  if (FILLER_WORDS.has(lower)) return false;
  return true;
}

export type SpecialRole = 'kr-num' | 'kr-unit' | null;

const NUMBER_RE = /^\d+(?:[.,]\d+)?$/;
const ATTACHED_KR_RE = /^\d+(?:[.,]\d+)?(%|x|×)$/i;
const METRIC_WORD_RE = /^(?:bleu|accuracy|f1|%|x|×|params|parameters|gpus?|days?|hours?)$/i;

export interface WordTokenInput {
  text: string;
  paraId: number;
  isCite: boolean;
}

export interface WordAnalysisResult {
  specialRoles: SpecialRole[];
  /** Paired word index for key results (e.g. "28.4" <-> "BLEU") */
  pairIndex: (number | null)[];
  modelName: string | null;
}

function isTitleNameLike(word: string): boolean {
  if (IGNORE_MODEL_WORDS.has(word)) return false;
  if (word.length < 2) return false;
  const capitals = (word.match(/[A-Z]/g) ?? []).length;
  const hasDigit = /\d/.test(word);
  // Acronyms or CamelCase with 2+ capitals, or capital + digits
  return capitals >= 2 || (capitals >= 1 && hasDigit);
}

function isBodyNameCandidate(word: string): boolean {
  if (IGNORE_MODEL_WORDS.has(word)) return false;
  if (word.length < 2) return false;
  if (!/^[A-Z][A-Za-z0-9-]*$/.test(word)) return false;
  // Ignore common all-lowercase-after-cap 2-letter words like "In", "At", "To", "Of"
  if (word.length === 2 && !/[A-Z]{2}|[A-Z]\d/.test(word)) return false;
  return true;
}

export function detectModelName(title: string, words: WordTokenInput[]): string | null {
  const scores = new Map<string, number>();
  const addScore = (word: string, pts: number) => {
    scores.set(word, (scores.get(word) ?? 0) + pts);
  };

  // 1. Score name-like words in the title
  const colonIdx = title.indexOf(':');
  const titleParts = title.split(/\s+/);
  let charPos = 0;
  for (const rawTok of titleParts) {
    const clean = rawTok.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9-]+$/g, '');
    if (clean && isTitleNameLike(clean)) {
      const beforeColon = colonIdx !== -1 && charPos < colonIdx;
      addScore(clean, beforeColon ? 6 : 2);
    }
    charPos += rawTok.length + 1;
  }

  // 2. Score words introduced in the text by "we propose / introduce / present ..."
  //    or "called / named / dubbed X"
  let introCountdown = 0;
  let calledCountdown = 0;
  let lastPara = -1;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.paraId !== lastPara) {
      introCountdown = 0;
      calledCountdown = 0;
      lastPara = w.paraId;
    }

    const lower = w.text.toLowerCase();
    const prevLower = i > 0 && words[i - 1].paraId === w.paraId ? words[i - 1].text.toLowerCase() : '';

    if (
      prevLower === 'we' &&
      (lower === 'propose' || lower === 'introduce' || lower === 'present')
    ) {
      introCountdown = 12;
      continue;
    }

    if (lower === 'called' || lower === 'named' || lower === 'dubbed') {
      calledCountdown = 3;
      continue;
    }

    if (calledCountdown > 0) {
      calledCountdown -= 1;
      if (isBodyNameCandidate(w.text)) {
        addScore(w.text, 3);
        calledCountdown = 0;
      } else if (lower !== 'the' && lower !== 'a' && lower !== 'an') {
        calledCountdown = 0;
      }
    }

    if (introCountdown > 0) {
      introCountdown -= 1;
      if (isBodyNameCandidate(w.text)) {
        addScore(w.text, 3);
        introCountdown = 0;
      }
    }
  }

  let bestWord: string | null = null;
  let bestScore = 0;
  for (const [word, score] of scores.entries()) {
    if (score > bestScore) {
      bestScore = score;
      bestWord = word;
    }
  }

  return bestScore > 0 ? bestWord : null;
}

export function analyzeWords(title: string, words: WordTokenInput[]): WordAnalysisResult {
  const n = words.length;
  const specialRoles: SpecialRole[] = new Array(n).fill(null);
  const pairIndex: (number | null)[] = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    const w = words[i];
    if (w.isCite) continue;

    if (ATTACHED_KR_RE.test(w.text)) {
      specialRoles[i] = 'kr-num';
      continue;
    }

    if (i + 1 < n && words[i + 1].paraId === w.paraId && !words[i + 1].isCite) {
      if (NUMBER_RE.test(w.text) && METRIC_WORD_RE.test(words[i + 1].text)) {
        specialRoles[i] = 'kr-num';
        specialRoles[i + 1] = 'kr-unit';
        pairIndex[i] = i + 1;
        pairIndex[i + 1] = i;
        i += 1;
      }
    }
  }

  const modelName = detectModelName(title, words);
  return { specialRoles, pairIndex, modelName };
}
