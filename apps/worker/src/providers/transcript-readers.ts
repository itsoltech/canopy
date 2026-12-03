import type { TurnHarness } from "../journal/index.ts";
import { readClaudeTurn } from "./claude/transcript.ts";
import { readCodexTurn } from "./codex/transcript.ts";
import { readGrokTurn } from "./grok/transcript.ts";
import type { HarnessRecord } from "./harness-record.ts";

type TranscriptReader = (harness: TurnHarness, turnId: string) => Promise<HarnessRecord | undefined>;

/** Register each adapter under the harness id it persists in the journal. */
const transcriptReaders = new Map<string, TranscriptReader>([
  ["claude", (h) => readClaudeTurn(h.transcript, h.sessionId, h.offset)],
  ["codex", (h, turnId) => readCodexTurn(h.transcript, h.offset, h.providerTurn, turnId, h.sessionId)],
  ["grok", (h, turnId) => readGrokTurn(h.transcript, h.sessionId, h.offset, turnId)],
]);

export const transcriptReader = (id: string) => transcriptReaders.get(id);

export function registerTranscriptReader(id: string, reader: TranscriptReader): () => void {
  if (transcriptReaders.has(id)) throw new Error(`A transcript reader is already registered for ${id}.`);
  transcriptReaders.set(id, reader);
  let registered = true;

  return () => {
    if (registered) transcriptReaders.delete(id);
    registered = false;
  };
}
