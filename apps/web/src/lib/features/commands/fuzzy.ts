/**
 * Fuzzy matching for the command palette: the query's characters in order anywhere in the text
 * (case-insensitive), scored so that matches at word starts, in runs and early in the text rank first;
 * matches scattered over the insides of words are rejected.
 * `indices` are the matched positions of `text` (for highlighting).
 *
 *   commandMatcher("nt")({ title: "New thread" })   // { score: …, indices: [0, 4] }
 *   commandMatcher("xyz")({ title: "New thread" })  // undefined
 */
export interface FuzzyMatch {
  readonly score: number;
  readonly indices: readonly number[];
}

const WORD_START = 8;
const TEXT_START = 2;
const CAMEL = 6;
const RUN = 6;
const GAP = 0.5;
const LEADING_GAP = 0.1;

const isSeparator = (char: string) => /[\s\-_/.:·,()[\]]/.test(char);

/** Bonus for a match at `index`: the start of a word (or the text), a camelCase hump, else nothing. */
function bonusAt(text: string, index: number): number {
  if (index === 0) return WORD_START + TEXT_START;

  // Some characters expand during case folding, e.g. dotted capital I.
  if (index >= text.length) return 0;
  const before = text[index - 1]!;

  if (isSeparator(before)) return WORD_START;
  const char = text[index]!;

  if (before === before.toLowerCase() && char !== char.toLowerCase()) return CAMEL;

  return 0;
}

interface Scratch {
  scores: Float64Array;
}

function matchWord(q: string, text: string, scratch: Scratch): FuzzyMatch | undefined {
  const t = text.toLowerCase();
  const m = q.length;
  const n = t.length;

  if (m > n) return undefined;

  // Quick reject: not even a subsequence.
  for (let i = 0, j = 0; i < m; i++, j++) {
    j = t.indexOf(q[i]!, j);

    if (j < 0) return undefined;
  }

  // At character i only positions i through n - m + i leave room for the rest.
  // Store scores by (i, skipped characters). A run stays in the same column.
  const width = n - m + 1;

  if (scratch.scores.length < m * width) scratch.scores = new Float64Array(m * width);
  const ending = scratch.scores;

  for (let i = 0; i < m; i++) {
    const row = i * width;
    let best = -Infinity;

    for (let skip = 0; skip < width; skip++) {
      const j = i + skip;
      const previous = i === 0 ? -Infinity : ending[row - width + skip]!;

      // Carry the best earlier match across a gap, instead of storing a second matrix.
      best = Math.max(previous, best - GAP);

      if (q[i] !== t[j]) ending[row + skip] = -Infinity;
      else {
        const bonus = bonusAt(text, j);
        ending[row + skip] = i === 0 ? bonus - j * LEADING_GAP : Math.max(previous + RUN + bonus, best + bonus);
      }
    }
  }

  const last = (m - 1) * width;
  let end = 0;

  for (let k = 1; k < width; k++) if (ending[last + k]! > ending[last + end]!) end = k;
  const score = ending[last + end]!;

  if (!Number.isFinite(score)) return undefined;
  const indices: number[] = [];

  for (let i = m - 1; i >= 0; i--) {
    indices[i] = i + end;

    if (!i) break;
    const here = ending[i * width + end]! - bonusAt(text, i + end);
    const previous = (i - 1) * width;

    if (Math.abs(ending[previous + end]! + RUN - here) < 1e-9) continue;

    // Break ties in favor of the earliest match, as for the final character.
    let pick = 0;
    let pickScore = -Infinity;

    for (let k = 0; k <= end; k++) {
      const value = ending[previous + k]! - (end - k) * GAP;

      if (value > pickScore) {
        pickScore = value;
        pick = k;
      }
    }

    end = pick;
  }

  // Too scattered to be meant: more pieces starting inside a word than one (one per three characters
  // typed for longer queries), e.g. "ocean" in "navigation collapse expand"; a single character only at a
  // word start. Pieces at word starts are always fine ("nt" in "New thread").
  let inside = 0;

  for (let i = 0; i < m; i++)
    if ((i === 0 || indices[i - 1] !== indices[i]! - 1) && bonusAt(text, indices[i]!) === 0) inside += 1;

  if (inside > (m === 1 ? 0 : Math.max(1, Math.floor(m / 3)))) return undefined;
  // A whole-word or prefix hit beats a scattered one with the same bonuses.
  const exact = t.startsWith(q) ? 4 : t.includes(q) ? 2 : 0;

  return { score: score + exact, indices };
}

/** A command's searchable text: its title (highlighted) and extra keywords (matched, never shown). */
export interface Searchable {
  readonly title: string;
  readonly keywords?: string | undefined;
}

/** How much a keyword match counts against a title match. */
const KEYWORD_WEIGHT = 0.6;

/**
 * Every word of the query must match the title or the keywords; the score is the sum, the indices are
 * those of the title matches. Undefined when a word matches neither.
 */
export function commandMatcher(query: string) {
  const words = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());

  const scratch = { scores: new Float64Array(0) };
  // Project, worker and directory are often shared by thousands of threads.
  const keywords = new Map<string, number[]>();

  function keywordScores(text: string) {
    const cached = keywords.get(text);

    if (cached) return cached;
    const scores = words.map((word) => (matchWord(word, text, scratch)?.score ?? -Infinity) * KEYWORD_WEIGHT);
    keywords.set(text, scores);

    return scores;
  }

  return (item: Searchable): FuzzyMatch | undefined => {
    const extra = item.keywords ? keywordScores(item.keywords) : undefined;
    let score = 0;
    const indices = new Set<number>();

    for (let i = 0; i < words.length; i++) {
      const title = matchWord(words[i]!, item.title, scratch);
      const keyword = extra?.[i] ?? -Infinity;

      if (title && title.score >= keyword) {
        if (words.length === 1) return title;
        score += title.score;

        for (const index of title.indices) indices.add(index);
      } else if (keyword !== -Infinity) score += keyword;
      else return undefined;
    }

    return { score, indices: [...indices].sort((a, b) => a - b) };
  };
}
