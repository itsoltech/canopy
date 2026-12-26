import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { ui } from "@canopy/contracts";

const minute = 60_000;
const playfulDescription = "Show occasional jokes and short typing effects";

export const playfulPreference = {
  title: "Playful mode",
  description: `${playfulDescription} on this device.`,
  shortDescription: `${playfulDescription}.`,
  choices: ["on", "off"],
  defaultValue: "on",
} as const;

export const thinkingDelay = 45_000;
export const idleDelay = 30 * minute;
const highTokenUsage = 1_000_000n;

const lines = {
  placeholder: { chance: 0.04, minutes: 45, text: ["My job is to write slop prompts.", "Make no mistakes."] },
  thinking: { chance: 0.12, minutes: 30, text: ["Cook mode", "Mega cooking…", "Let it cook…"] },
  subagents: { chance: 0.2, minutes: 30, text: ["Bang, bang, bang"] },
  parallel: { chance: 0.25, minutes: 60, text: ["If it crashes my PC, so be it.", "Don't do this at home kids."] },
  idle: { chance: 0.15, minutes: 120, text: ["I heard you guys were on break."] },
  rewind: { chance: 0.15, minutes: 60, text: ["You're fired"] },
  model: { chance: 0.12, minutes: 45, text: ["This is way above my pay grade. Talk to him."] },
  commit: { chance: 0.25, minutes: 30, text: ["Do the git thing"] },
  usage: { chance: 0.1, minutes: 60, text: ["Nobody burns my tokens except for me"] },
  highUsage: { chance: 0.15, minutes: 60, text: ["Melt tokens and evaporate water"] },
  fork: { chance: 0.1, minutes: 45, text: ["Swarm, hallucinate and have some fun"] },
};

export type Line = keyof typeof lines;

export type LineContext = Line | "cost" | "smallGroup" | undefined;

export type ThreadQuote = {
  threadId: string;
  kind: "rewind" | "restore" | "model" | "commit" | "fork";
  text: string;
};

export const quoteIcons = {
  idle: "clock",
  rewind: "arrow-uturn-left",
  restore: "arrow-path",
  model: "arrows-right-left",
  commit: "git-branch",
  fork: "git-fork",
  subagents: "bolt-double",
  parallel: "cpu-chip",
  usage: "bolt",
} as const;

export function usageContext(view: "cost" | "tokens", tokens: bigint): LineContext {
  if (tokens <= 0n) return;

  if (view === "cost") return "cost";

  return tokens >= highTokenUsage ? "highUsage" : "usage";
}

/** Opening a populated view, refreshing counters or finishing work is not a new action. */
export function lineOnChange(previous: LineContext, next: LineContext): Line | undefined {
  switch (next) {
    case "cost":
    case "smallGroup":
      return;
    case "usage":
    case "highUsage":
      return previous === "cost" ? next : undefined;
    case "subagents":
      return previous === "smallGroup" ? next : undefined;
    case "parallel":
      return previous === "smallGroup" || previous === "subagents" ? next : undefined;
    default:
      return next;
  }
}

export type PromptEffect = "swarm" | "heat" | "zerg" | "idea";

const phrases =
  /(?:^|[^\p{L}\p{M}\p{N}_])(swarm[ \t]+it|megacook|zerg[ \t]+it|ultra(?:[ \t]+|-)?think|think[ \t]+(?:hard(?:er)?|even[ \t]+harder|(?:really|very)[ \t]+hard|deeply))(?![\p{L}\p{M}\p{N}_])/giu;

function effectOf(phrase: string): PromptEffect {
  switch (phrase[0]?.toLowerCase()) {
    case "s":
      return "swarm";
    case "z":
      return "zerg";
    case "t":
    case "u":
      return "idea";
    default:
      return "heat";
  }
}

/** Only an insertion completing a whole phrase at the caret can start a burst. */
export function promptEffect(before: string, after: string): PromptEffect | undefined {
  if (/^[\p{L}\p{M}\p{N}_]/u.test(after)) return;

  for (const match of before.matchAll(phrases)) {
    if (match.index + match[0].length === before.length && match[1]) return effectOf(match[1]);
  }

  return undefined;
}

const gradients = {
  swarm: ["cyan", "sky", "blue", "violet"],
  heat: ["amber", "orange", "rose"],
  zerg: ["violet", "fuchsia", "pink"],
  idea: ["cyan", "teal", "emerald", "lime"],
} as const;

/** Per draft, across all plain-text segments. Keep the work bounded even for a pasted transcript. */
export function promptHighlights() {
  let remaining = 3;

  return function* highlights(text: string) {
    if (!remaining || text.length < 7) return;

    for (const match of text.matchAll(phrases)) {
      const phrase = match[1];

      if (!phrase) continue;
      const tones = gradients[effectOf(phrase)];
      const start = match.index + match[0].length - phrase.length;
      const letters = phrase.replace(/[ \t]+/g, "").length;
      let at = start;
      let letter = 0;

      for (const [i, tint] of tones.entries()) {
        const from = at;
        const end = Math.round(((i + 1) * letters) / tones.length);

        while (letter < end) {
          if (text[at] !== " " && text[at] !== "\t") letter++;
          at++;
        }

        yield { from, to: at, tint };
      }

      if (--remaining === 0) return;
    }
  };
}

type StorageAccess = () => {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

/** Only timestamps cross tabs. A failed roll also rests, so remounts cannot turn it into a sure thing. */
export class PlayfulMode {
  readonly #until = new Map<string, number>();
  readonly #previous = new Map<Line, number>();
  #undo: { id: string; until: number } | undefined;

  constructor(
    private readonly preference: () => string,
    private readonly storage?: StorageAccess,
    private readonly now = Date.now,
    private readonly random = Math.random,
  ) {}

  get enabled() {
    return this.preference() === "on";
  }

  #cooling(key: string, now: number) {
    if ((this.#until.get(key) ?? 0) > now) return true;

    try {
      const until = Number(this.storage?.().getItem(`canopy:playful:${key}`));

      return until > now && until <= now + 120 * minute;
    } catch {
      return false;
    }
  }

  #rest(key: string, until: number) {
    this.#until.set(key, until);

    try {
      this.storage?.().setItem(`canopy:playful:${key}`, String(until));
    } catch {
      // The in-memory limit still applies without browser storage.
    }
  }

  line(kind: Line): string | undefined {
    if (!this.enabled) return;
    const now = this.now();

    if (this.#cooling("text", now) || this.#cooling(kind, now)) return;
    const { chance, minutes, text } = lines[kind];

    if (this.random() >= chance) {
      this.#until.set(kind, now + minute);

      return;
    }

    this.#rest("text", now + 5 * minute);
    this.#rest(kind, now + minutes * minute);
    const previous = this.#previous.get(kind);
    const index = previous === undefined ? Math.floor(this.random() * text.length) : (previous + 1) % text.length;
    this.#previous.set(kind, index);

    return text[index];
  }

  effect(kind: PromptEffect, reduced: boolean) {
    if (!this.enabled || reduced) return false;
    const now = this.now();

    if (this.#cooling("effects", now) || this.#cooling(kind, now)) return false;
    this.#rest("effects", now + 3000);
    this.#rest(kind, now + 2 * minute);

    return true;
  }

  rewound(id: string) {
    const line = this.line("rewind");
    this.#undo = line ? { id, until: this.now() + 15_000 } : undefined;

    return line;
  }

  restored(id: string): string | undefined {
    if (this.#undo?.id !== id) return;
    const { until } = this.#undo;
    this.#undo = undefined;

    return this.enabled && this.now() < until ? "No, you're rehired. Sorry." : undefined;
  }

  idleSince(thread: ui.Thread): number | undefined {
    if (
      this.enabled &&
      thread.status === "idle" &&
      thread.lastActivityAt &&
      !thread.pendingInteractions &&
      !thread.hasPendingRequests &&
      !thread.policyPausedTurnId &&
      !thread.pendingProviderSelection &&
      !thread.backgroundTasks
    )
      return timestampMs(thread.lastActivityAt);

    return undefined;
  }
}

export function commitCommand(text: string) {
  return /^![ \t]*git[ \t]+commit(?:[ \t]|$)/.test(text);
}

/** Only concurrent work on the same home worker counts toward the local load hint. */
export function groupContext(
  agents: readonly { state: string; thread: { nodeId: string; workerId: string } }[],
): LineContext {
  if (!agents.length || agents.some((agent) => agent.state === "waiting")) return;

  if (agents.length < 3) return "smallGroup";
  const counts = new Map<string, number>();
  let working = 0;

  for (const { state, thread } of agents) {
    if (state !== "working") continue;
    working++;

    if (thread.nodeId || !thread.workerId) continue;
    const count = (counts.get(thread.workerId) ?? 0) + 1;

    if (count >= 4) return "parallel";
    counts.set(thread.workerId, count);
  }

  return working >= 3 ? "subagents" : "smallGroup";
}
