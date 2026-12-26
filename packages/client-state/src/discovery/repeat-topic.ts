// Only short, self-contained requests are candidates. Skip payloads, identifiers, dated tasks
// and instructions to act on an external system, even when a report is part of the request.
const unsafe =
  /\b(?:password|passphrase|api|keys?|secrets?|credentials?|tokens?|pin|private|personal|confidential|payroll|salary|bank|credit card|medical|patient|email|address|login|send|post|publish|upload|delete|push|merge|deploy|buy|transfer|sign in|never|once|this time|remember|forget)\b|\b(?:hasł|sekret|klucz|prywatn|poufn|dane osob|wynagrodz|pacjen|wyślij|opublikuj|usuń|przelej|zaloguj|jednorazow)/iu;

const polite = /^(?:please |(?:can|could|would) you (?:please )?|proszę |czy możesz )/u;
const prepare = /^(?:prepare|make|write|give me|create|generate|draft|run|przygotuj|zrób|napisz|stwórz|wygeneruj) /u;

const actionWords = [
  ["analysis", /^(?:analy[sz]e|analysis|przeanalizuj|analiz[ęay])$/u],
  ["procedure", /^(?:checklist|procedure|instructions|procedur[ęay]|instrukcj[ęae]|checklist[ęay])$/u],
  ["report", /^(?:summari[sz]e|report|recap|summary|digest|raport|podsumuj|podsumowanie)$/u],
  ["review", /^(?:review|audit|inspect|check|przejrzyj|oceń|sprawdź|przegląd|audyt)$/u],
] as const;

const filler =
  /^(?:a|an|the|of|for|in|my|our|on|to|from|please|today|yesterday|daily|weekly|last|this|past|week|day|current|latest|brief|short|give|me|z|w|ze|dla|na|proszę|mi|dzisiaj|dziś|wczoraj|tygodnia|ostatniego|tygodniow[ye]|dzienn[ye]|krótki[e]?)$/u;

// A generic "Review this" or "Prepare a report" doesn't identify a subject. Keep distinguishing
// words such as project areas and filters, so "open invoices" cannot match "paid invoices".
const subject =
  /^(?:sales|revenue|traffic|metrics|performance|expenses|costs|orders|invoices?|backlog|support|issues?|tickets?|bugs?|prs?|changes|commits?|code|releases?|deployments?|builds?|ci|tests?|progress|status|risks?|logs?|errors?|analytics|inventory|onboarding|sprzedaż\p{L}*|przychod\p{L}*|koszt\p{L}*|zamówie\p{L}*|faktur\p{L}*|zgłosze\p{L}*|zadani\p{L}*|kod\p{L}*|zmian\p{L}*|wydani\p{L}*|wdroże\p{L}*|test\p{L}*|postęp\p{L}*|status\p{L}*|błęd\p{L}*|logów)$/u;

/** Normalize the task and subject in memory only. Never persist these words or use them as a prompt. */
export function repeatTopic(prompt: string) {
  if (prompt.length > 300) return;
  const text = prompt.trim().normalize("NFKC").toLowerCase().replace(polite, "");

  if (!/^[\p{L} ’',-]+[.?]?$/u.test(text) || unsafe.test(text)) return;

  const terms =
    text
      .replace(prepare, "")
      .replace(/\bpull requests?\b/g, "prs")
      .match(/[\p{L}]+/gu) ?? [];

  const words = terms.filter((word) => !filler.test(word));
  const actions = actionWords.filter(([, pattern]) => words.some((word) => pattern.test(word)));
  const [action] = actions;

  if (!action || actions.length !== 1 || (!prepare.test(text) && !action[1].test(words[0] ?? ""))) return;
  const topic = words.filter((word) => !action[1].test(word));

  if (topic.length > 10 || !topic.some((word) => subject.test(word))) return;

  return [action[0], ...topic].join(" ");
}
