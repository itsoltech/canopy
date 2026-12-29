import { createHash } from "node:crypto";
import { fromBinary } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { hasPlatformNote } from "@canopy/domain";
import { messageExcerpt } from "@canopy/db/sqlite-client";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { timestampText } from "../sql-values.ts";
import type { MessagePage, MessageRow } from "./project-message-search.ts";
import { movedKeys, type MovedKey } from "./provider-history-moved-index.ts";
import { StoredThreadFields } from "./stored-thread-fields.ts";

type Destination = Pick<MessageRow, "id" | "title" | "archived"> & { size: number; moved_at: string };

async function speech(reader: StoredThreadFields, key: MovedKey) {
  if (key.kind === "input") {
    const t = fromBinary(ui.TurnSchema, await reader.entity(key));

    if (t.shellCommand !== undefined || !["user", "import", "agent_bus", "linked_agent"].includes(t.trigger)) return;

    return {
      body: t.messageText || (!t.platformNote && !hasPlatformNote(t.inputText) ? t.inputText : ""),
      agent: t.trigger === "agent_bus" || t.trigger === "linked_agent",
      item: "",
      date: t.queuedAt ?? t.startedAt,
    };
  }

  if (key.kind === "steer" && key.itemId) {
    const s = fromBinary(ui.SteerSchema, await reader.entity(key));

    if (
      s.shellCommand !== undefined ||
      s.sender?.botId ||
      s.backgroundItemIds.length ||
      s.prChecks.length ||
      s.watchdogs.length
    )
      return;

    return { body: s.text, agent: Boolean(s.sender || s.sourceThreadId), item: key.itemId, date: s.createdAt };
  }

  if (key.category !== "agent_message") return;
  const entry = fromBinary(ui.TimelineItemSchema, await reader.entity(key));
  const item = entry.item;

  if (!item || item.parentItemId || item.content.case !== "agentMessage") return;

  return { body: item.content.value.text, agent: true, item: item.itemId, date: entry.completedAt };
}

/** A moved thread's older turns only exist in a packed snapshot. Skip private entities by wire offset
 * and keep at most a page plus a lookahead across both sources. */
export function movedMessageMatches(
  sql: SqlClient.SqlClient,
  visible: Statement.Fragment,
  p: MessagePage,
  rows: MessageRow[],
) {
  return Effect.gen(function* () {
    const moved = yield* sql<Destination>`SELECT d.*,length(m.history) AS size,m.moved_at
      FROM (${visible}) d JOIN computer_moved_threads m ON m.thread_id=d.id`;

    const run = Effect.runPromiseWith(yield* Effect.context<never>());

    for (const d of moved) {
      const reader = new StoredThreadFields(
        { query: <A extends object>(text: string, params: unknown[]) => run(sql.unsafe<A>(text, params)) },
        d.id,
        d.size,
      );

      const keys = yield* Effect.promise(() => movedKeys(reader, (1n << 64n) - 1n, true));

      for (const entry of keys) {
        if (entry.kind !== "input" && entry.kind !== "steer" && entry.category !== "agent_message") continue;
        const message = yield* Effect.promise(() => speech(reader, entry));

        if (!message) continue;
        const excerpt = messageExcerpt(message.body, p.phrase);

        if (!excerpt) continue;
        const at = message.date ? timestampText(message.date) : d.moved_at;
        const key = createHash("sha256").update(`${d.id}:${entry.turn}:${message.item}`).digest("hex");

        if (p.cursor && (at > p.cursor.at || (at === p.cursor.at && key >= p.cursor.key))) continue;
        const index = rows.findIndex((r) => r.at < at || (r.at === at && r.key < key));
        rows.splice(index < 0 ? rows.length : index, 0, {
          ...d,
          src: d.id,
          turn_id: entry.turn,
          item_id: message.item,
          agent: message.agent,
          at,
          key,
          ...excerpt,
        });

        if (rows.length > p.limit + 1) rows.pop();
      }
    }
  });
}
