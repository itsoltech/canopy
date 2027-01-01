import type { ui } from "@canopy/contracts";
import { redactCredentials } from "@canopy/domain/failures";
import { skillRequestStart } from "./thread-skill.ts";

export type ReuseTarget = "template" | "schedule" | "bot" | "automation";

export interface ReuseDraft {
  target: ReuseTarget;
  scope: string;
  threadId: string;
  turnId: string;
  current: string;
  earlier: readonly string[];
  partial: boolean;
  combine: boolean;
}

export function instructionLimit(target: ReuseTarget) {
  if (target === "bot") return 32_000;

  if (target === "automation") return 16_000;

  return undefined;
}

/** The agent's answer qualifies a turn. Only an owner's message can supply text to another editor. */
export function ownerRequest(turn: ui.Turn) {
  return (
    turn.status === "completed" &&
    turn.trigger === "user" &&
    !turn.sourceKind &&
    !turn.sourceThreadId &&
    !turn.scheduleId &&
    !turn.interactionRequestId &&
    !turn.sender &&
    !turn.botId &&
    !turn.inherited &&
    !turn.fromThreadId &&
    !turn.rewindId &&
    !turn.withdrawn &&
    turn.shellCommand === undefined
  );
}

export function hasCredentials(value: string) {
  return (
    redactCredentials(value) !== value ||
    /-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|xox[baprs]-|AKIA[A-Z0-9]{16}|AIza[\w-]{30}|eyJ[\w-]+\.eyJ)|:\/\/[^/\s]+:[^/\s]+@/i.test(
      value,
    ) ||
    /\b(?:api[ _-]?key|passphrase|password|token|secret|hasło|sekret|klucz api|pin)\s*(?:[:=]|is\s|to\s)\s*\S/iu.test(
      value,
    )
  );
}

export function messageProblem(text: string, limit?: number) {
  if (limit && text.trim().length > limit)
    return `Shorten the instructions to ${limit.toLocaleString()} characters or fewer.`;

  if (/^[!/]/.test(text.trimStart())) return "Start with a message instead of a command.";

  if (hasCredentials(text)) return "Remove credentials before continuing.";

  return undefined;
}

export function reusableMessage(turn: ui.Turn) {
  if (!ownerRequest(turn) || turn.attachments.length || turn.mentions.length || turn.quotes.length) return;
  const prompt = turn.messageText.trim();

  if (!prompt || prompt.startsWith(skillRequestStart) || /^\[canopy\]/i.test(prompt) || messageProblem(prompt)) return;

  return prompt;
}

/** The current thread already holds its visible turns in timeline order. Stop at this reply, even
 * when there are newer messages. Never load a page or fall back to expanded input or agent text. */
export function earlierRequests(view: { ownTurns: readonly ui.Turn[]; steers: readonly ui.Steer[] }, turnId: string) {
  const turns = view.ownTurns;
  const end = turns.findIndex((turn) => turn.id === turnId);

  if (end <= 0) return [];
  const steered = new Set(view.steers.filter((steer) => steer.status === "delivered").map((steer) => steer.turnId));
  const messages: string[] = [];

  for (const turn of turns.slice(0, end)) {
    if (steered.has(turn.id)) continue;
    const text = reusableMessage(turn);

    // Older input is less visible when choosing the scope. Leave out pasted transcripts and secrets.
    if (
      !text ||
      /[\p{Cf}\0]|^[ \t]*(?:>|\x60{3}|~{3}|\[canopy\]|(?:agent|system|assistant|tool)[ \t]*:)/imu.test(text) ||
      /\b(?:api[ _-]?key|password|passphrase|access[ _-]?token|secret|hasło|sekret|klucz api)\b/iu.test(text)
    )
      continue;
    messages.push(text);
  }

  return messages;
}
