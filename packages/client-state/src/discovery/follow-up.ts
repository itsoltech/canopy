import type { ui } from "@canopy/contracts";
import { tryOwnMaterial } from "./example-input.ts";
import { checkWords, hasRecurrence, requestedTiming } from "./message-timing.ts";
import type { PlanTiming } from "./schedule-plan.ts";
import { invoiceName } from "./new-thread-draft-tasks.ts";
import { skillRequestStart } from "./thread-skill.ts";

export type FollowUpKind =
  | "daily"
  | "weekly"
  | "skill"
  | "advisor"
  | "preview"
  | "checks"
  | "memory"
  | "example"
  | "invoices";

// Only the owner's request can select an action. A reply can rule one out, never supply its payload.
const noResult =
  /^(?:I (?:can[’']t|cannot|could(?:n[’']t| not)|(?:do not|don[’']t) have access|need access)|I[’']m unable|Nie (?:mogę|udało|mam dostępu))/i;

const privateTerms =
  /\b(?:password|passphrase|api[ _-]?key|secret|credential|token|pin|private key|hasło|hasła|sekret)\b/i;

const preference = /^(?:i prefer|my preference is|wolę|preferuję) [\p{L} ,’'–-]{3,160}\.?$/iu;
const privatePreference = /\b(?:remember|memory|forget|private|temporary|zapamięt|pamięci|prywatn|tymczasow)/i;

const summary = /\b(?:report|summary|summari[sz]e|recap|digest|raport|podsumuj|podsumowanie)\b/i;
const week = /\b(?:(?:last|past) (?:7|seven) days|(?:last|this|past) week|ostatnich 7 dni|tydzień|tygodnia)/i;

const weekly =
  /\bweekly (?:\w+ )?(?:report|summary|update|digest|recap)\b|tygodniow[ye] (?:raport|podsumowanie)|(?:raport|podsumowanie) tygodniow[ye]/i;

const daily =
  /\b(?:yesterday|daily|every morning|each morning|every day|past 24 hours|last 24 hours|wczoraj|codzienn)/i;

const slack = /\bslack[ua]?\b/i;

const avoidRepeat =
  /\b(?:one-off|just once|only once|(?:do not|don[’']t|never) repeat|schedule|reschedule|cancel|pause|stop|tylko raz|nie powtarzaj|zaplanuj|anuluj|wstrzymaj)\b/i;

const review = /\b(?:review|audit|analy[sz]e|przejrzyj|oceń|sprawdź|przeanalizuj)(?!\p{L})/iu;
const code = /\b(?:code|pr|pull request|diff|patch|commit|changes|kod|zmiany)\b/i;

const site = /\b(?:web ?site|web ?page|site|page|homepage|css|html|layout|frontend|stron[ęay]|witryn[ęay])(?!\p{L})/iu;

const fix = /\b(?:fix|repair|update|redesign|restyle|change|napraw|popraw|zmień)(?!\p{L})/iu;
const checks = /\b(?:ci|github actions|(?:pr|pull request|failed|failing) checks)\b/i;
const failure = /\b(?:fail(?:ed|ing|ure|ures|s)?|broken|error|red|błąd|błędy|awari[ęa]|nie przechodzi)(?!\p{L})/iu;

const format =
  /\b(?:template|checklist|procedure|step[ -]by[ -]step|follow[ -]?up e-?mail|(?:this|the same|following) format|szablon|procedur[ęay]|krok po kroku|w tym formacie)(?!\p{L})/iu;

const create = /\b(?:create|write|draft|prepare|make|format|turn|napisz|stwórz|przygotuj|zrób)\b/i;

export function slackSummaryRequest(prompt: string) {
  const request = prompt.slice(0, 400);

  return slack.test(request) && summary.test(request);
}

function reportFrequency(request: string) {
  if (weekly.test(request)) return "weekly";

  if (!summary.test(request)) return;

  if (week.test(request)) return "weekly";

  if (daily.test(request) && slack.test(request)) return "daily";

  return undefined;
}

interface ReusedSchedule {
  prompt: string;
  frequency: PlanTiming["frequency"];
  time?: string;
  weekday?: string;
}

/** Re-read the reviewed instructions. A short last edit can belong to a weekly report. */
export function reusedSchedule(prompt: string, fallback: "weekly" | "daily"): ReusedSchedule {
  const parts = prompt.split(/\n\s*\n/);

  for (const part of parts.reverse()) {
    if (part.length <= 500 && hasRecurrence(checkWords(part))) return { prompt, ...requestedTiming(part) };
  }

  return { prompt, frequency: reportFrequency(prompt.slice(0, 400)) ?? fallback };
}

export function completedRequest(turn: ui.Turn, answer: string) {
  const prompt = turn.messageText.trim();

  if (
    turn.trigger !== "user" ||
    turn.status !== "completed" ||
    turn.sourceKind ||
    turn.inherited ||
    turn.rewindId ||
    turn.withdrawn ||
    turn.botId ||
    turn.shellCommand !== undefined ||
    !prompt ||
    prompt.startsWith(skillRequestStart) ||
    !answer.trim() ||
    noResult.test(answer.trimStart())
  )
    return;

  return prompt;
}

function plain(turn: ui.Turn) {
  return !turn.attachments.length && !turn.quotes.length && !turn.mentions.length;
}

export function repeatable(turn: ui.Turn) {
  return plain(turn) && !privateTerms.test(turn.messageText) && !avoidRepeat.test(turn.messageText);
}

export function followUpKind(turn: ui.Turn, answer: string): FollowUpKind | undefined {
  const prompt = completedRequest(turn, answer);

  if (!prompt) return;
  const request = prompt.slice(0, 400);

  if (preference.test(prompt))
    return plain(turn) && !privateTerms.test(prompt) && !privatePreference.test(prompt) ? "memory" : undefined;

  if (plain(turn) && tryOwnMaterial(prompt)) return "example";

  const file = turn.attachments[0];

  if (
    file &&
    turn.attachments.length === 1 &&
    !turn.quotes.length &&
    (invoiceName.test(file.name) || /\binvoice\b|\bfaktur[ęay]/iu.test(request)) &&
    !privateTerms.test(request)
  )
    return "invoices";

  const frequency = reportFrequency(request);

  if (frequency) return repeatable(turn) ? frequency : undefined;

  if (checks.test(request) && failure.test(request)) return "checks";

  if (site.test(request) && fix.test(request)) return "preview";

  if (review.test(request) && code.test(request)) return "advisor";

  if (create.test(request) && (format.test(request) || /\b(?:report|raport)\b/i.test(request))) return "skill";

  return undefined;
}
