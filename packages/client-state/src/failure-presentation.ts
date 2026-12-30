import type { ui } from "@canopy/contracts";
import type { ChatErrorView } from "@canopy/domain/bot-chat";
import { ownMessage, waitingTurn } from "@canopy/domain/queue";
import { classifyFailure, type FailureCode } from "@canopy/domain/failures";
import { codexLoginProblem } from "@canopy/domain/codex-login-problems";
import { isPlatformNote } from "./steer-note.ts";

export const policyPauseExplanation =
  "The provider flagged a request under its usage policy. Your work is saved. Review your request and send a new message to continue.";

const explanations: Record<FailureCode, string> = {
  policy_rejection: "The provider flagged a request under its usage policy.",
  auth_required: "Your provider login was rejected or has expired.",
  cli_missing:
    "The agent CLI is missing or does not start on this worker. Install it, or fix its path in provider settings.",
  model_unavailable: "This model is not available for this provider. Choose a different model.",
  usage_limit: "A usage or turn limit was reached. Wait for it to reset or check your plan, then retry.",
  combined_audio_limit:
    "The recordings exceeded the audio limit. Send a text message to continue without the earlier audio.",
  worker_update_required: "This worker can’t resume the thread. Update the worker, then retry.",
  network: "Canopy could not reach the provider, or the request timed out. Check the connection, then retry.",
  stream_cut_off:
    "The reply stopped before it was complete, possibly at its length limit. Retry with a shorter request, or change the model or reasoning effort.",
  process_exit:
    "The agent CLI stopped before it finished. Check what it already did, then retry. If it stops again, check provider settings.",
  configuration:
    "The provider rejected this request or its settings. Check the connection, credentials and model in provider settings.",
  vault_session_missing: "Canopy saved your decision. Send a new message to continue from chat history.",
  connection_changed:
    "Codex could not use this thread with the current connection. Restore its previous connection in provider settings, then retry.",
  tool_approval: "The agent CLI blocked this Canopy tool before approval. Update the worker, then retry.",
  provider_disabled: "This provider is off on this worker. Check its status in provider settings, then retry.",
  provider_unavailable: "The provider is temporarily unavailable. Retry in a few minutes.",
  internal: "Canopy had an internal error. Retry. If it happens again, copy the details and report them.",
};

// Through a proxy, the account behind a rejection or limit is the proxy's, not the user's plan.
const proxyExplanations = new Map<FailureCode, string>([
  ["auth_required", "The proxy rejected its credentials. Check its saved connection key, then test the proxy."],
  ["usage_limit", "The proxy reported a usage limit. Wait for it to reset or check the proxy's accounts, then retry."],
]);

// Older gateways stored this platform failure as a configuration error. Keep the original code in details.
const legacyMissingSession =
  "Canopy saved your decision, but the bot couldn’t resume its session. Send a message to continue from chat history.";

export function botFailureNotice(error: ChatErrorView, name = "The bot") {
  if (
    error.source === "platform" &&
    (error.code === "vault_session_missing" ||
      (error.code === "configuration" && error.detail === legacyMissingSession))
  )
    return { heading: `${name} couldn’t resume the chat`, classification: "vault_session_missing", showActions: false };

  return {
    heading: `${name} couldn't reply`,
    classification: error.code === "vault_session_missing" ? classifyFailure(error.detail) : "",
    showActions: true,
  };
}

/** How a turn or bot failure reads for people, from its message and code (web: FailureNotice, mobile: FailureNotice). */
export function failurePresentation(message: string, code: string, proxy: boolean, classification = "") {
  // Older gateways classified a worker's disabled profile as an internal error.
  const legacy = classification === "internal" && code === "PROVIDER_UNAVAILABLE";
  const kind = classifyFailure(message, legacy ? code : classification || code);

  return {
    kind,
    explanation:
      kind === "vault_session_missing"
        ? explanations[kind]
        : codexLoginProblem(message) || (proxy && proxyExplanations.get(kind)) || explanations[kind],
    model: kind === "model_unavailable" || kind === "stream_cut_off",
    settings: [
      "auth_required",
      "cli_missing",
      "configuration",
      "connection_changed",
      "process_exit",
      "provider_disabled",
      "usage_limit",
    ].includes(kind),
    proxy: proxy && ["auth_required", "configuration", "network", "provider_unavailable"].includes(kind),
  };
}

/** Result notifications have no place in the composer's queue of editable owner messages. */
export function policyReports(turns: readonly ui.Turn[]): ui.Turn[] {
  return turns.filter((turn) => !turn.inherited && !turn.rewindId && turn.sourceKind === "report" && waitingTurn(turn));
}

/** Review the owner's last input up to the paused turn, which can itself be an automatic report. */
export function policyReviewText(turns: readonly ui.Turn[], steers: readonly ui.Steer[], pausedTurnId: string): string {
  if (!pausedTurnId) return "";
  const paused = turns.find((turn) => turn.id === pausedTurnId && !turn.inherited && !turn.rewindId);

  if (!paused || paused.status !== "failed" || paused.withdrawn) return "";

  // Steers arrive in creation order. Only delivered messages actually joined the turn.
  const delivered = new Map<string, ui.Steer>();

  for (const steer of steers) {
    if (
      steer.status === "delivered" &&
      !steer.sourceThreadId &&
      !steer.sender &&
      !isPlatformNote(steer) &&
      steer.shellCommand === undefined
    )
      delivered.set(steer.turnId, steer);
  }

  let latest: ui.Turn | undefined;

  for (const turn of turns) {
    if (
      turn.inherited ||
      turn.rewindId ||
      turn.withdrawn ||
      turn.status === "queued" ||
      turn.status === "cancelled" ||
      turn.ordinal > paused.ordinal ||
      (latest && turn.ordinal <= latest.ordinal)
    )
      continue;

    if (delivered.has(turn.id) || (ownMessage(turn) && turn.shellCommand === undefined)) latest = turn;
  }

  if (!latest) return "";
  const steer = delivered.get(latest.id);
  const message = steer ?? latest;
  // Content-only messages may have a platform note with file paths in inputText.
  const body = steer?.text ?? latest.messageText;

  if (body) return body;

  if (message.quotes.length || message.attachments.length)
    return [
      ...message.quotes.flatMap((quote) => [quote.text, quote.comment]),
      ...message.attachments.map((file) => file.name),
    ]
      .filter(Boolean)
      .join("\n");

  return steer || latest.platformNote ? "" : latest.inputText;
}
