import { withSqliteReadOffload } from "@canopy/db/sqlite-client";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { researchTrials } from "./autoresearch-trials.ts";

export interface ResearchPeriod {
  first: number;
  last: number;
  improved: number;
  qualified: number;
  rejected: number;
  guardrail: number;
  supported: number;
  uncertain: number;
  contradicted: number;
  example: number;
  negative: number | null;
  unexplored: number | null;
}

// The ten most recent rounds have their own detail budget. Earlier periods grow
// fourfold, with a final catch-all for runs beyond 10,240 rounds. Keep the parent
// set in a list subquery so SQLite needn't scan it once for every trial.
function periods(sql: SqlClient.SqlClient, owner: string, id: string, round: number) {
  return sql<ResearchPeriod>`
    WITH expanded AS (
      SELECT DISTINCT parent_idx FROM autoresearch_trials
      WHERE owner_user_id=${owner} AND run_id=${id} AND parent_idx>0 AND idx<=${round}
    )
    SELECT min(idx) AS first, max(idx) AS last,
      count(*) FILTER (WHERE decision='improved') AS improved,
      count(*) FILTER (WHERE decision='qualified') AS qualified,
      count(*) FILTER (WHERE decision='rejected') AS rejected,
      count(*) FILTER (WHERE decision='guardrail') AS guardrail,
      count(*) FILTER (WHERE decision='supported') AS supported,
      count(*) FILTER (WHERE decision='uncertain') AS uncertain,
      count(*) FILTER (WHERE decision='contradicted') AS contradicted,
      coalesce(max(idx) FILTER (WHERE decision IN ('improved','qualified','supported')), max(idx)) AS example,
      max(idx) FILTER (WHERE decision IN ('rejected','guardrail','contradicted')) AS negative,
      coalesce(min(idx) FILTER (WHERE decision IN ('uncertain','supported','improved','qualified')
        AND idx NOT IN (SELECT parent_idx FROM expanded)),
        min(idx) FILTER (WHERE idx NOT IN (SELECT parent_idx FROM expanded))) AS unexplored
    FROM autoresearch_trials
    WHERE owner_user_id=${owner} AND run_id=${id} AND idx BETWEEN 1 AND ${round - 10}
      AND decision IN ('improved','qualified','rejected','guardrail','supported','uncertain','contradicted')
    GROUP BY CASE
      WHEN idx>${round - 40} THEN 1 WHEN idx>${round - 160} THEN 2
      WHEN idx>${round - 640} THEN 3 WHEN idx>${round - 2560} THEN 4
      WHEN idx>${round - 10240} THEN 5 ELSE 6 END
    ORDER BY first`;
}

interface Match {
  idx: number;
  excerpt: string;
}

// Only an explicit phrase search reads the prose. Skip the proposal that requested
// the lookup and keep context around a match even deep inside a long review.
function search(sql: SqlClient.SqlClient, owner: string, id: string, round: number, query: string) {
  if (!query) return Effect.succeed<Match[]>([]);

  if (/^#\d+$/.test(query)) {
    const idx = Number(query.slice(1));

    return Effect.succeed(idx <= round ? [{ idx, excerpt: "" }] : []);
  }

  return sql<Match>`
    WITH hits AS MATERIALIZED (
      SELECT idx, canopy_message_excerpt(
        concat_ws(char(10), trial_json->>'hypothesis',trial_json->>'prediction',trial_json->>'falsification',
          trial_json->>'analysis',trial_json->>'evidence'), ${query.normalize()}) AS match
      FROM autoresearch_trials
      WHERE owner_user_id=${owner} AND run_id=${id} AND idx<${round} AND decision<>'pending'
        AND match IS NOT NULL
      ORDER BY idx DESC LIMIT 3
    )
    SELECT idx, (match->>'before') || (match->>'match') || (match->>'after') AS excerpt
    FROM hits ORDER BY idx DESC`;
}

export function earlierFindings(owner: string, id: string, round: number, query: string, parents: number[]) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const history = round > 10 ? yield* periods(sql, owner, id, round) : [];
    const matches = yield* search(sql, owner, id, round, query);
    const ids = new Set([...parents, ...matches.map(({ idx }) => idx)]);

    for (const { example, negative, unexplored } of history) {
      ids.add(example);

      if (negative !== null) ids.add(negative);

      if (unexplored !== null) ids.add(unexplored);
    }

    const rows = ids.size ? yield* researchTrials(owner, id, [...ids]) : [];
    const trials = rows.filter((trial) => trial.index <= round && trial.decision !== "pending");

    return { history, matches: matches.filter(({ idx }) => trials.some((trial) => trial.index === idx)), trials };
  }).pipe(withSqliteReadOffload());
}
