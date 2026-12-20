import { Effect } from "effect";
import type { SqlClient } from "effect/sql";

/** The generation and clock are read in the same transaction as the messages. */
export const botChatScope = (id: string, generation = "") => (generation ? `chat:${id}:${generation}` : `chat:${id}`);

// Changing the history projection replaces the cached tail once, without changing its reset generation.
export const botChatProjectionScope = (id: string, generation = "", omitRoutineActivity = false) =>
  botChatScope(id, generation) + (omitRoutineActivity ? ":routine-history-v3" : ":routine-activity-v3");

const parseCursor = (cursor: string) => /^([a-f0-9-]{36}):(\d{1,19}):(.+)$/.exec(cursor.replace(/:[a-f0-9]{64}$/, ""));

const historyScope = (scope: string | undefined) =>
  scope?.replace(/:(thread-excerpts|routine-(activity|history)(?:-v[23])?)$/, "");

/** An offline mirror may trail the active conversation or come from a restored database. */
export function botMirrorCanResume(mirrored: string, requested: string, id: string) {
  const prior = parseCursor(requested);
  const scope = historyScope(prior?.[3]);

  if (!prior || (scope !== botChatScope(id) && !scope?.startsWith(`chat:${id}:`))) return true;
  const mirror = parseCursor(mirrored);

  if (!mirror) return scope === botChatScope(id); // Legacy mirrors predate resets.

  if (mirror[1] !== prior[1]) return false;

  if (historyScope(mirror[3]) !== scope) {
    // After a restore two different reset generations can have the same (or overlapping) revisions.
    // Only the live home can order those branches. A known pre-reset history can advance to its first summary.
    return scope === botChatScope(id) && BigInt(mirror[2]!) > BigInt(prior[2]!);
  }

  return BigInt(mirror[2]!) >= BigInt(prior[2]!);
}

/** Cursor scope prevents a checkpoint for one chat/exchange from suppressing another's history. */
export function botViewCursor(sql: SqlClient.SqlClient, owner: string, scope: string, cursor: string, bot?: string) {
  return Effect.gen(function* () {
    const clock = (yield* sql<{ epoch: string; revision: string }>`SELECT epoch,CAST(revision AS TEXT) AS revision
      FROM bot_view_clock WHERE owner_user_id=${owner}`)[0];

    const current = clock ? `${clock.epoch}:${clock.revision}:${scope}` : "";
    const match = parseCursor(cursor);

    if (
      !clock ||
      !match ||
      match[1] !== clock.epoch ||
      match[3] !== scope ||
      BigInt(match[2]!) > BigInt(clock.revision)
    )
      return { cursor: current };

    const changes = yield* sql<{ revision: string; bot_id: string; kind: string; entity_id: string }>`
      SELECT CAST(revision AS TEXT) AS revision,bot_id,kind,entity_id FROM bot_view_changes WHERE owner_user_id=${owner}
        AND revision>CAST(${match[2]!} AS BIGINT) AND revision<=CAST(${clock.revision} AS BIGINT)`;

    if (BigInt(changes.length) !== BigInt(clock.revision) - BigInt(match[2]!)) return { cursor: current };
    const own = changes.filter((c) => !bot || c.bot_id === bot);

    if (own.some((c) => c.kind === "reset")) return { cursor: current };
    const keys = (kind: string) => [...new Set(own.filter((c) => c.kind === kind).map((c) => c.entity_id))];

    return { cursor: current, selection: { ids: keys("bot_messages"), turns: keys("bot_turns") } };
  });
}
