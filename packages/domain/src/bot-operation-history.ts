import { createHash } from "node:crypto";
import { Schema } from "effect";

const kind = "bot_operations";
const rows = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.JsonObject)));
const payload = Schema.decodeUnknownSync(Schema.String);
const fingerprint = (text: string) => createHash("sha256").update(text).digest("hex");

export const operationHistoryEntry = (text: string) => ({ kind, role: "tool", text });

export function operationRecordFingerprints(text: string) {
  return text ? rows(text).map((row) => fingerprint(JSON.stringify(row))) : [];
}

export function withoutOperationHistory(historyJson: string) {
  return JSON.stringify(rows(historyJson).filter((entry) => entry["kind"] !== kind));
}

/** Fingerprint the exact records exposed to the provider, including their IDs and observed states. */
export function operationHistoryFingerprints(historyJson: string) {
  if (!historyJson || historyJson === "[]") return [];

  try {
    return rows(historyJson).flatMap((entry) =>
      entry["kind"] === kind ? operationRecordFingerprints(payload(entry["text"])) : [],
    );
  } catch {
    // Preserve legacy opaque history. Without individual record identities, any change
    // to what was supplied requires rebuilding. Never log schema errors containing history.
    return [`opaque/${fingerprint(historyJson)}`];
  }
}
