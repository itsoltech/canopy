import { isNumber } from "./json.ts";
import { isToken, lexMarkdown } from "./markdown/lex.ts";
import { splitSentinels, withSentinels, type SentinelRange } from "./markdown/sentinels.ts";

const hints = {
  orchestrate:
    "Lead the work. Delegate clearly scoped tasks to available subagents. Track progress and dependencies, resolve blockers, review each result, and integrate and verify the final work yourself.",
  ultrathink:
    "Before choosing a solution, examine assumptions, constraints, and dependencies. Compare viable approaches and their trade-offs. Look for counterexamples and failure modes that could change your decision.",
  swarm:
    "When it makes sense, split independent parts of this task among subagents or workers and run them in parallel.",
  zerg: "Start every independent subtask in parallel as soon as possible. Use as many subagents or workers as make sense within available resources and permissions. Keep dependent steps in order.",
  megacook:
    "Analyze the task in depth, check edge cases, verify the result, and polish the details without taking shortcuts.",
};

export type PromptRange = SentinelRange & { kind: keyof typeof hints };

export type PromptShortcut = PromptRange & { hint: string };

// Capture the leading boundary instead of using lookbehind so the same matcher runs on native clients.
const phrase =
  /(?:^|[^\p{L}\p{M}\p{N}_@#$./\\-])(swarm[ \t]+it|zerg[ \t]+it|megacook|orchestrate|ultra(?:[ \t]+|-)?think|think[ \t]+(?:hard(?:er)?|even[ \t]+harder|(?:really|very)[ \t]+hard|deeply))(?![\p{L}\p{M}\p{N}_/\\-]|\.[\p{L}\p{N}_]|\()/giu;

function kindOf(trigger: string): PromptShortcut["kind"] {
  switch (trigger[0]?.toLowerCase()) {
    case "s":
      return "swarm";
    case "z":
      return "zerg";
    case "o":
      return "orchestrate";
    case "m":
      return "megacook";
    default:
      return "ultrathink";
  }
}

// Direct negations, questions about the phrase itself and simple assignments are not instructions.
const literalPrefix =
  /(?:=|\b(?:not|never|don['’]t|nie|what (?:does|is)|co (?:znaczy|oznacza)|const|let|var|function))\s*[*_]*$/iu;

function* candidates(text: string) {
  for (const match of text.matchAll(phrase)) {
    const trigger = match[1]!;
    const kind = kindOf(trigger);
    const end = match.index + match[0].length;
    const start = end - trigger.length;

    if (literalPrefix.test(text.slice(Math.max(0, start - 48), start))) continue;
    yield { start, end, kind, hint: hints[kind] };
  }
}

const logLine =
  /^(?: {4}|\t|\s*(?:\[|\d{1,2}:\d{2}|(?:\d{4}[-/])?\d\d[-/]\d\d(?:T|\s)|\S+\s+\||at\s+\S+\s*\(|\$\s|\/\/))/;

const syslog = /^\s*(?:<\d+>)?[a-z]{3}\s+\d{1,2}\s+\d\d:\d\d:\d\d\s/i;

const logLevel = /^(?:TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|FATAL|CRITICAL|LOG)\b/;

const logField =
  /\blevel=|(?:^|\[)(?:trace|debug|info|notice|warn(?:ing)?|error|fatal|critical|logs?|stdout|stderr)\s*[:\]|]/i;

const logHeader = /^\s*(?:logs?|output|stack trace|stdout|stderr|logi)\s*:\s*$/i;

type Tokens = ReturnType<typeof lexMarkdown>;

/** Retain line boundaries for logs and delimiters for quoted prose, even across emphasis. */
function prose(tokens: Tokens): string {
  return tokens
    .map((token): string => {
      if (isToken(token, "text")) return token.tokens ? prose(token.tokens) : token.raw;

      if (isToken(token, "strong") || isToken(token, "em")) return prose(token.tokens);

      if (isToken(token, "br")) return token.raw;

      if (isToken(token, "list")) return token.items.map((item) => prose(item.tokens)).join("\n") + "\n";

      if (isToken(token, "paragraph") || isToken(token, "heading")) {
        if (token.tokens.some((part) => isToken(part, "html"))) return "\n";

        return prose(token.tokens) + "\n";
      }

      return isToken(token, "code") || isToken(token, "blockquote") || token.type === "space" ? "\n" : "\ufffc";
    })
    .join("");
}

const closingQuotes = new Map([
  ['"', '"'],
  ["'", "'"],
  ["“", "”"],
  ["„", "”“"],
  ["‘", "’"],
  ["«", "»"],
  ["»", "«"],
  ["「", "」"],
  ["`", "`"],
]);

/** Exclude quoted phrases, keeping contractions such as "let's" in normal prose. */
function* instructions(text: string) {
  let quote = "";
  let log = false;

  for (const line of text.split("\n")) {
    if (!line.trim()) log = false;

    if (logHeader.test(line)) log = true;

    const trimmed = line.trimStart();

    if (log || logLine.test(line) || syslog.test(line) || logLevel.test(trimmed) || logField.test(trimmed)) continue;
    let start = 0;

    for (const match of line.matchAll(/['‘’"“”„«»「」`]/gu)) {
      const delimiter = match[0];

      // Apostrophes within words do not open or close a quotation.
      if (
        (delimiter === "'" || delimiter === "’") &&
        /[\p{L}\p{N}]/u.test(line[match.index + 1] ?? "") &&
        /[\p{L}\p{N}]/u.test(line[match.index - 1] ?? "")
      )
        continue;

      if (quote) {
        if (quote.includes(delimiter)) {
          quote = "";
          start = match.index + 1;
        }
      } else {
        const close = closingQuotes.get(delimiter);

        if (!close || (delimiter === "'" && match.index && /[\p{L}\p{N}]/u.test(line[match.index - 1]!))) continue;
        yield line.slice(start, match.index);
        quote = close;
      }
    }

    if (!quote) yield line.slice(start);
  }
}

/** Keep the original UTF-16 offsets even when Markdown normalizes newlines or strips delimiters.
 * Each candidate becomes a numbered marker. Only markers surviving in unquoted prose count. */
export function promptShortcuts(text: string, excluded: readonly SentinelRange[] = []): PromptShortcut[] {
  if (text.length < 7 || /^\s*(?:!|\/goal\b)/i.test(text)) return [];
  const matches = [...candidates(text)];

  if (!matches.length) return [];

  try {
    const source = withSentinels(text.replace(/[\uE000\uE001]/g, "\ufffc"), [...excluded, ...matches]);
    const valid: PromptShortcut[] = [];

    for (const part of instructions(prose(lexMarkdown(source.text, true)))) {
      for (const index of splitSentinels(part)) {
        if (!isNumber(index)) continue;
        const match = matches[index - excluded.length];

        if (match) valid.push(match);
      }
    }

    if (valid.some(({ kind }) => kind === "zerg")) {
      for (const match of valid) {
        if (match.kind === "swarm") match.hint = hints.zerg;
      }
    }

    return valid;
  } catch {
    // Malformed or deeply nested Markdown must never prevent editing or sending.
    return [];
  }
}

/** Keep the same bounded set in the editor and history, including every distinct shortcut. */
export function previewShortcuts(shortcuts: readonly PromptShortcut[]) {
  const seen = new Set<PromptShortcut["kind"]>();

  return shortcuts.filter(({ kind }, index) => {
    if (index >= 3 && seen.has(kind)) return false;
    seen.add(kind);

    return true;
  });
}

/** Order instructions independently of their position and apply each effective hint once. */
export function promptGuidance(shortcuts: readonly PromptShortcut[]): string {
  const active = new Set(shortcuts.map(({ hint }) => hint));

  return Object.values(hints)
    .filter((hint) => active.has(hint))
    .join(" ");
}
