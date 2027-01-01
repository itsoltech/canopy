import { parseResearchTrial, researchPageSize, type ResearchTrial } from "@canopy/domain/autoresearch";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

type TrialRow = { data: string; marked: number };

function unpack({ data, marked }: TrialRow): ResearchTrial {
  return { ...parseResearchTrial(data), marked: !!marked };
}

export function researchTrials(owner: string, id: string, indices: readonly number[]) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<TrialRow>`SELECT trial_json AS data,marked FROM autoresearch_trials
    WHERE owner_user_id=${owner} AND run_id=${id}
    AND idx IN (SELECT value FROM json_each(${JSON.stringify(indices)})) ORDER BY idx`;

    return rows.map(unpack);
  });
}

// The original get action has no continuation token. Check its wire budget before
// loading full trial text. Current clients use sync and details for every run.
export function singleMessageTrials(owner: string, id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const scope = sql`owner_user_id=${owner} AND run_id=${id}`;

    const [size] = yield* sql<{ bytes: number }>`
     SELECT coalesce(sum(octet_length(trial_json)+20),0) AS bytes FROM autoresearch_trials WHERE ${scope}`;

    if (!size || size.bytes > 2 * 1024 * 1024) return;

    const rows = yield* sql<TrialRow>`SELECT trial_json AS data,marked FROM autoresearch_trials
     WHERE ${scope} ORDER BY idx`;

    return rows.map(unpack);
  });
}

// Each lookup is bounded independently. A distant leader and a pending proposal's parent
// must stay visible even when the most recent ten rounds all went down a different branch.
export function researchWindow(owner: string, id: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const scope = sql`owner_user_id=${owner} AND run_id=${id}`;

    const rows = yield* sql<TrialRow>`SELECT trial_json AS data,marked FROM autoresearch_trials
     WHERE ${scope} AND idx IN (
       SELECT 0 UNION ALL
       SELECT idx FROM (SELECT idx FROM autoresearch_trials WHERE ${scope} ORDER BY idx DESC LIMIT 10)
       UNION ALL SELECT (SELECT idx FROM autoresearch_trials WHERE ${scope} AND decision IN ('improved','qualified') ORDER BY idx DESC LIMIT 1)
       UNION ALL SELECT (SELECT parent_idx FROM autoresearch_trials WHERE ${scope} ORDER BY idx DESC LIMIT 1)
     ) ORDER BY idx`;

    return rows.map(unpack);
  });
}

export function saveResearchTrial(owner: string, id: string, revision: number, trial: ResearchTrial) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const data = JSON.stringify({ ...trial, marked: undefined });
    yield* sql`INSERT INTO autoresearch_trials(owner_user_id,run_id,idx,modified,trial_json)
     VALUES(${owner},${id},${trial.index},${revision},${data})
     ON CONFLICT(owner_user_id,run_id,idx) DO UPDATE SET modified=excluded.modified,trial_json=excluded.trial_json`;

    if (!trial.sources.length) return 0;

    const sources = yield* sql`INSERT INTO autoresearch_sources(owner_user_id,run_id,url)
     SELECT ${owner},${id},value FROM json_each(${JSON.stringify(trial.sources)}) WHERE true
     ON CONFLICT DO NOTHING RETURNING url`;

    return sources.length;
  });
}

// The caller holds the same transaction for the run revision and the bookmark.
export function markResearchTrial(owner: string, id: string, index: number, marked: boolean) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const [current] = yield* sql<{ marked: number }>`SELECT marked FROM autoresearch_trials
    WHERE owner_user_id=${owner} AND run_id=${id} AND idx=${index}`;

    if (!current) return false;

    if (!!current.marked === marked) return true;

    const [run] = yield* sql<{ revision: number }>`UPDATE autoresearch_runs SET revision=revision+1
     WHERE owner_user_id=${owner} AND id=${id} RETURNING revision`;

    if (!run) return false;
    yield* sql`UPDATE autoresearch_trials SET marked=${Number(marked)},modified=${run.revision}
    WHERE owner_user_id=${owner} AND run_id=${id} AND idx=${index}`;

    return true;
  });
}

export function trialDelta(owner: string, id: string, revision: number, after: number, until: number) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // Seek by index for initial pagination and by modification for sparse updates.
    const byChange = revision < 0 ? sql`` : sql`INDEXED BY autoresearch_trials_modified`;

    // A single SQLite statement binds the cursor to the returned page, including empty deltas.
    const rows = yield* sql<TrialRow & { revision: number | null; idx: number }>`
    SELECT revision,-1 AS idx,0 AS marked,CASE
      WHEN revision=${revision} THEN ''
      WHEN ${after}>=0 THEN json_set(state_json,'$.run.report','')
      ELSE state_json END AS data
    FROM autoresearch_runs WHERE owner_user_id=${owner} AND id=${id}
    UNION ALL SELECT NULL AS revision,idx,marked,data FROM (
    SELECT idx,marked,json_set(json_remove(trial_json,'$.falsification','$.review','$.files','$.samples','$.artifacts','$.items'),
     '$.analysis','','$.evidence','','$.candidateJson','','$.sourceCount',json_array_length(trial_json,'$.sources'),
     '$.sources',json('[]'),'$.brief',json('true')) AS data
    FROM autoresearch_trials ${byChange}
    WHERE owner_user_id=${owner} AND run_id=${id}
     AND idx>${after} AND idx<=${until} ${revision < 0 ? sql`` : sql`AND modified>${revision}`}
    ORDER BY idx LIMIT ${researchPageSize + 1}) ORDER BY idx`;

    const head = rows[0];

    if (!head || head.revision === null) return;

    return {
      revision: head.revision,
      stateJson: head.data,
      trials: rows.slice(1, researchPageSize + 1).map(unpack),
      more: rows.length > researchPageSize + 1,
    };
  });
}

export function exportTrials(owner: string, id: string, after: number, until: number) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<TrialRow & { parent: string | null }>`
     SELECT t.trial_json AS data,t.marked,p.trial_json AS parent FROM autoresearch_trials t
      LEFT JOIN autoresearch_trials p ON p.owner_user_id=t.owner_user_id AND p.run_id=t.run_id AND p.idx=t.parent_idx
     WHERE t.owner_user_id=${owner} AND t.run_id=${id} AND t.idx>${after} AND t.idx<=${until}
     ORDER BY t.idx LIMIT 64`;

    const parents = new Map<number, ResearchTrial>();
    const trials: ResearchTrial[] = [];
    let bytes = 0;

    for (const row of rows) {
      const trial = unpack(row);
      bytes += Buffer.byteLength(row.data);

      if (row.parent && trial.parentIndex !== undefined && !parents.has(trial.parentIndex)) {
        parents.set(trial.parentIndex, parseResearchTrial(row.parent));
        bytes += Buffer.byteLength(row.parent);
      }

      trials.push(trial);

      if (bytes >= 512 * 1024) break;
    }

    return { trials, parents: [...parents.values()] };
  });
}
