import { SqlClient } from "effect/sql";
import { runDatabase } from "../database-runner.ts";
import type { MemoryNote } from "./model.ts";
import { historyMessages, type HistoryMessage } from "./note-review-history.ts";
import type { MemoryRuntime } from "./store.ts";

// Prefer concrete terms in the note to incidental discussion later in the thread.
// Keep a single contiguous window so quoted text always maps to the original message.
function rank(message: HistoryMessage, words: Set<string>, limit: number) {
  const hits = new Set<string>();
  let start = 0;

  for (const match of message.text.matchAll(/[\p{L}\p{N}_-]{4,}/gu)) {
    const term = match[0].toLowerCase();

    if (!words.has(term)) continue;

    if (!hits.size) start = Math.max(0, match.index - Math.floor(limit / 3));
    hits.add(term);
  }

  const text = message.text.slice(start, start + limit).toWellFormed();
  const score = Math.min(hits.size, 5) + (message.relation === "later" ? 0 : 3);

  return { message, text, score };
}

export async function reviewContext(
  runtime: MemoryRuntime,
  owner: string,
  notes: Map<string, MemoryNote>,
  budget: number,
) {
  const refs = [...notes.values()].filter((n) => "projectId" in n.scope && n.source?.kind === "thread");
  const history = new Map<string, { message: HistoryMessage; text: string }>();
  const records = [];

  if (!refs.length || budget < 300) return { history, records: [] };

  const messages = await runDatabase(
    runtime,
    SqlClient.SqlClient.use((sql) =>
      historyMessages(
        sql,
        owner,
        refs.map((n) => ({ note_id: n.id })),
      ),
    ),
  );

  const limit = Math.min(1000, Math.max(300, Math.floor(budget / refs.length / 3) - 125));
  const groups = [];

  for (const [target, note] of notes) {
    const words = new Set(
      [note.title, ...note.aliases, note.body]
        .join(" ")
        .toLowerCase()
        .match(/[\p{L}\p{N}_-]{4,}/gu),
    );

    const ranked = messages
      .filter((row) => row.note_id === note.id)
      .map((row) => rank(row, words, limit))
      .filter((row) => row.score > 0 || row.message.author === "owner")
      .sort((a, b) => b.score - a.score);

    groups.push({ target, ranked });
  }

  // Round robin gives each note a chance even when the first one has a long history.
  for (let i = 0; i < 8; i++) {
    for (const { target, ranked } of groups) {
      const row = ranked[i];

      if (!row) continue;
      const { message, text } = row;
      const id = "h" + (history.size + 1);

      const record = {
        id,
        target,
        author: message.author,
        at: message.at,
        relation: message.relation,
        text,
      };

      const size = JSON.stringify(record).length + 1;

      if (size > budget) continue;
      budget -= size;
      history.set(id, row);
      records.push(record);
    }
  }

  return { history, records };
}
