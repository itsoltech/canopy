import { Effect } from "effect";
import { databaseNow } from "../store/storage-sql.ts";
import type { Database } from "@canopy/consolidation/catalog";
import type { ConsolidationInput } from "@canopy/consolidation/types";

export function stageSqliteRoutes(sql: Database, input: ConsolidationInput, targetNode: string) {
  return Effect.gen(function* () {
    const owner = input.target.ownerUserId;
    const source = input.source.nodeId;

    const divergent = yield* sql<{ key: string }>`SELECT DISTINCT s.item_id AS key FROM temp.cc_redirect_edges s
      JOIN main.computer_redirects d USING(kind,item_id,from_node_id)
      WHERE d.owner_user_id=${owner} AND d.home_node_id<>s.home_node_id ORDER BY key`;

    yield* sql`INSERT INTO temp.cc_redirect_edges SELECT kind,item_id,from_node_id,home_node_id,home_name,moved_at
      FROM main.computer_redirects WHERE owner_user_id=${owner}`;
    yield* sql`CREATE TEMP TABLE cc_home_ids(kind TEXT,id TEXT,node_id TEXT,PRIMARY KEY(kind,id,node_id))`;
    yield* sql`INSERT INTO temp.cc_home_ids
      SELECT 'thread',id,${targetNode} FROM main.threads WHERE owner_user_id=${owner} AND moved_to IS NULL
      UNION ALL SELECT 'bot',id,${targetNode} FROM main.bots WHERE owner_user_id=${owner} AND moved_to IS NULL
      UNION ALL SELECT 'thread',id,${source} FROM temp.cc_threads
      UNION ALL SELECT 'bot',id,${source} FROM temp.cc_bots`;

    const duplicate = yield* sql<{ key: string }>`SELECT id AS key FROM temp.cc_home_ids
      GROUP BY kind,id HAVING count(*)>1 ORDER BY key`;

    const contradicted = yield* sql<{ key: string }>`SELECT DISTINCT h.id AS key FROM temp.cc_home_ids h
      JOIN temp.cc_redirect_edges e ON e.kind=h.kind AND e.item_id=h.id AND e.from_node_id=h.node_id
      WHERE h.node_id=${source} AND e.home_node_id<>h.node_id ORDER BY key`;

    yield* sql`CREATE INDEX temp.cc_redirect_origin ON cc_redirect_edges(kind,item_id,from_node_id)`;
    yield* sql`CREATE TEMP TABLE cc_local_thread_ids AS SELECT t.id,t.owner_user_id
      FROM main.threads t JOIN temp.cc_redirect_edges e ON e.item_id=t.id AND e.kind='thread'
        AND e.from_node_id=${source} AND e.home_node_id=${targetNode}
      WHERE t.owner_user_id=${owner} AND t.moved_to IS NULL`;
    yield* buildRouteMap(sql);

    return [
      ...divergent.map(({ key }) => ({ table: "computer_redirects", key, reason: "redirect_destinations_disagree" })),
      ...duplicate.map(({ key }) => ({ table: "computer_redirects", key, reason: "two_active_homes" })),
      ...contradicted.map(({ key }) => ({ table: "computer_redirects", key, reason: "active_row_has_departure" })),
    ];
  });
}

/** Cache the route walk for each known item and origin. Cycles, paths exceeding 64 hops
 * and unknown origins deliberately have no resolution, preserving the original routed ref. */
function buildRouteMap(sql: Database) {
  return Effect.gen(function* () {
    yield* sql`CREATE TEMP TABLE cc_resolved(kind TEXT,id TEXT,origin TEXT,ref TEXT,PRIMARY KEY(kind,id,origin)) WITHOUT ROWID`;
    yield* sql`INSERT INTO temp.cc_resolved
      WITH RECURSIVE edges(kind,id,node,next) AS MATERIALIZED (
        SELECT kind,item_id,substr(from_node_id,1,16),min(substr(home_node_id,1,16))
        FROM temp.cc_redirect_edges GROUP BY 1,2,3
      ), homes(kind,id,node) AS MATERIALIZED (
        SELECT DISTINCT kind,id,substr(node_id,1,16) FROM temp.cc_home_ids
      ), starts(kind,id,node) AS (SELECT kind,id,node FROM homes UNION SELECT kind,id,node FROM edges),
      walk(kind,id,origin,node,depth) AS (
        SELECT kind,id,node,node,1 FROM starts UNION ALL
        SELECT w.kind,w.id,w.origin,e.next,w.depth+1 FROM walk w
        JOIN edges e ON (e.kind,e.id,e.node)=(w.kind,w.id,w.node)
        WHERE w.depth<64 AND NOT EXISTS(SELECT 1 FROM homes h WHERE (h.kind,h.id,h.node)=(w.kind,w.id,w.node))
      )
      SELECT w.kind,w.id,w.origin,CASE WHEN h.id IS NOT NULL THEN w.id ELSE w.id||'~'||w.node END
      FROM walk w LEFT JOIN homes h ON (h.kind,h.id,h.node)=(w.kind,w.id,w.node)
      LEFT JOIN edges e ON (e.kind,e.id,e.node)=(w.kind,w.id,w.node)
      WHERE h.id IS NOT NULL OR (w.depth>1 AND e.id IS NULL)`;
  });
}

export function routedRef(sql: Database, value: string, kind: string, origin: string) {
  const v = sql.unsafe(value);

  return sql`coalesce((SELECT r.ref FROM temp.cc_resolved r WHERE
      (length(${v})=36 OR (length(${v})=53 AND substr(${v},37,1)='~' AND substr(${v},38) NOT GLOB '*[^0-9a-fA-F]*'))
      AND r.kind=${sql.unsafe(kind)} AND r.id=lower(substr(${v},1,36))
      AND r.origin=CASE WHEN length(${v})=36 THEN substr(${origin},1,16) ELSE substr(${v},38) END),${v})`;
}

export function rewritePins(sql: Database, origin: string, target: boolean, owner: string) {
  return Effect.gen(function* () {
    const table = target ? "main.user_settings" : "temp.cc_user_settings";
    yield* sql`CREATE TEMP TABLE cc_routed_settings AS SELECT user_id,settings FROM ${sql.unsafe(table)}
       WHERE user_id=${owner}`;

    for (const [kind, path] of [
      ["thread", "$.sidebar.pinnedThreadIds"],
      ["bot", "$.sidebar.pinnedBotIds"],
    ] as const) {
      const ref = routedRef(sql, "p.value", kind === "thread" ? "'thread'" : "'bot'", origin);
      yield* sql`UPDATE temp.cc_routed_settings AS s SET settings=json_set(s.settings,${path},json((
        SELECT json_group_array(ref ORDER BY pos) FROM (
          SELECT ${ref} AS ref,min(p.pos) AS pos FROM (
            SELECT j.key AS pos, CASE j.type WHEN 'text' THEN j.value WHEN 'null' THEN NULL
              ELSE canopy_pg_jsonb_text(s.settings->(${path} || '[' || j.key || ']')) END AS value
            FROM json_each(s.settings,${path}) j
          ) p GROUP BY 1)
      ))) WHERE json_type(s.settings,${path})='array'`;
    }

    // Editing both pin lists is one update to the user's settings.
    const version = target ? sql`,version=s.version+1` : sql``;
    yield* sql`UPDATE ${sql.unsafe(table)} AS s SET settings=r.settings${version}
      FROM temp.cc_routed_settings r WHERE r.user_id=s.user_id AND s.user_id=${owner}
        AND NOT canopy_json_equal(r.settings,s.settings)`;
    yield* sql`DROP TABLE temp.cc_routed_settings`;
  });
}

export function persistSqliteRoutes(sql: Database, input: ConsolidationInput, targetNode: string, targetName: string) {
  return Effect.gen(function* () {
    const owner = input.target.ownerUserId;
    const source = input.source.nodeId;
    yield* sql`WITH edges AS (SELECT e.*,row_number() OVER (PARTITION BY kind,item_id,from_node_id ORDER BY moved_at DESC,rowid) AS pos
      FROM temp.cc_redirect_edges e WHERE from_node_id<>${targetNode} AND (from_node_id=${source} OR home_node_id=${source})),
      aliases(kind,id,src,dst,name,at) AS (SELECT kind,item_id,from_node_id,home_node_id,home_name,moved_at FROM edges WHERE pos=1
        UNION ALL SELECT kind,id,${source},${targetNode},${targetName},${databaseNow(sql)} FROM temp.cc_home_ids WHERE node_id=${source})
      INSERT INTO main.computer_redirects(owner_user_id,kind,item_id,from_node_id,home_node_id,home_name,moved_at,basis)
      SELECT ${owner},kind,id,src,dst,name,at,'local_move' FROM aliases WHERE true
      ON CONFLICT(owner_user_id,kind,item_id,from_node_id) DO NOTHING`;
    yield* rewriteParents(sql, "main.threads", targetNode, owner);
    yield* sql`INSERT INTO main.bot_started_threads(thread_id,bot_id,use_bot_rules)
      SELECT t.id,b.id,0 FROM main.threads t JOIN temp.cc_home_ids b ON b.kind='bot' AND b.id=t.remote_parent_ref
      WHERE t.owner_user_id=${owner} AND t.moved_to IS NULL AND t.remote_parent_kind='bot' AND NOT t.remote_parent_detached
      ON CONFLICT(thread_id) DO NOTHING`;
    yield* rewritePins(sql, targetNode, true, owner);
    yield* sql`INSERT INTO main.computer_revocations(owner_user_id,node_id) VALUES(${owner},${source}) ON CONFLICT DO NOTHING`;
    yield* sql`DELETE FROM main.computer_peers WHERE owner_user_id=${owner} AND node_id=${source}`;
    yield* sql`DELETE FROM main.config_items WHERE owner_user_id=${owner} AND home_node_id=${source} AND kind IN('worker','computer')`;
  });
}

export function rewriteParents(
  sql: Database,
  table: "main.threads" | "temp.cc_threads",
  origin: string,
  owner: string,
) {
  const name = sql.unsafe(table);
  const target = table === "main.threads";

  return sql`WITH refs AS MATERIALIZED (SELECT t.id,t.remote_parent_kind AS kind,
    ${routedRef(sql, "t.remote_parent_ref", "t.remote_parent_kind", origin)} AS ref FROM ${name} t
    WHERE t.owner_user_id=${owner} AND t.remote_parent_kind IN('thread','bot') AND t.remote_parent_ref IS NOT NULL
      ${target ? sql`AND t.moved_to IS NULL AND instr(t.remote_parent_ref,'~')>0` : sql``})
    UPDATE ${name} AS t SET remote_parent_ref=r.ref,
      remote_parent_detached=NOT EXISTS(SELECT 1 FROM temp.cc_home_ids h WHERE h.kind=r.kind AND h.id=r.ref)
    FROM refs r WHERE r.id=t.id ${target ? sql`AND t.remote_parent_ref IS NOT r.ref` : sql``}`;
}
