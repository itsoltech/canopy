import { rowLock } from "../store/storage-sql.ts";
import { canonicalTime } from "../sql-values.ts";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { reflectionProposals } from "./reflection-prompt.ts";

type Proposal = NonNullable<ReturnType<typeof reflectionProposals>>[number];

export function saveReflectionProposal(
  sql: SqlClient.SqlClient,
  owner: string,
  projectId: string,
  now: Date,
  proposal: Proposal,
) {
  return Effect.gen(function* () {
    if (proposal.signal !== "reversal") {
      yield* sql`INSERT INTO memory_habits(id,owner_user_id,project_id,habit_key,rule,state,updated_at)
        VALUES(${Bun.randomUUIDv7()},${owner},${projectId},${proposal.key},${proposal.rule},'observing',${now})
        ON CONFLICT(owner_user_id,project_id,habit_key) DO NOTHING`;
    }

    const [habit] = yield* sql<{
      id: string;
      state: string;
      reversed_at: Date | null;
      updated_at: Date;
      note_id: string | null;
    }>`
      SELECT h.id,h.state,h.reversed_at,CASE WHEN n.updated_at>h.updated_at THEN n.updated_at ELSE h.updated_at END AS updated_at,h.note_id
      FROM memory_habits h LEFT JOIN agent_memory_notes n ON n.id=h.note_id AND n.owner_user_id=h.owner_user_id WHERE h.owner_user_id=${owner}
        AND h.project_id=${projectId} AND h.habit_key=${proposal.key} ${rowLock(sql, sql`FOR UPDATE OF h`)}`;

    if (!habit || habit.state === "rejected" || (["approved", "suspended"].includes(habit.state) && !habit.note_id))
      return;

    if (proposal.signal === "reversal") {
      const latest = proposal.evidence
        .map((s) => canonicalTime(s.created_at))
        .sort()
        .at(-1);

      if (!latest) return;

      if (habit.reversed_at && latest <= canonicalTime(habit.reversed_at)) return;

      // Historical requests cannot overrule a subsequent manual approval.
      if (habit.state === "approved" && latest <= canonicalTime(habit.updated_at)) return;

      const [newer] =
        yield* sql`SELECT 1 FROM memory_habit_evidence WHERE habit_id=${habit.id} AND created_at>=${latest} LIMIT 1`;

      if (newer) return;
      yield* sql`UPDATE memory_habits SET state=CASE WHEN state IN ('approved','suspended') THEN 'suspended' ELSE 'observing' END,
        reversed_at=${latest},revision=revision+1,updated_at=${now} WHERE id=${habit.id}`;
      yield* sql`DELETE FROM memory_habit_evidence WHERE habit_id=${habit.id}`;

      if (!habit.note_id) return;
    } else if (habit.state === "suspended") return;

    for (const source of proposal.evidence) {
      if (habit.reversed_at && canonicalTime(source.created_at) <= canonicalTime(habit.reversed_at)) continue;
      yield* sql`INSERT INTO memory_habit_evidence(habit_id,thread_id,message_id,family_id,created_at)
        VALUES(${habit.id},${source.thread_id},${source.message_id},${source.family_id},${source.created_at})
        ON CONFLICT DO NOTHING`;
    }

    if (proposal.signal === "reversal") return;
    yield* sql`UPDATE memory_habits SET state='pending',revision=revision+1,updated_at=${now}
      WHERE id=${habit.id} AND state='observing' AND EXISTS (
        SELECT count(*) FROM memory_habit_evidence e WHERE e.habit_id=${habit.id} AND e.created_at>=${new Date(now.getTime() - 60 * 86_400_000)}
          AND (reversed_at IS NULL OR e.created_at>reversed_at)
        HAVING count(DISTINCT thread_id)>=3 AND count(DISTINCT family_id)>=2)`;
  });
}
