import { withSqliteReadOffload } from "@canopy/db/sqlite-client";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { isSqlite, readStrings, slackTimeOrder, textArray } from "./sql.ts";
import type { ChannelScope, ChannelEntry, ChannelTopic } from "./channel-context-read.ts";

type SqliteTopicRow = Omit<ChannelTopic, "aliases" | "source_ids" | "dependencies" | "is_open"> & {
  aliases: string;
  source_ids: string;
  dependencies: string;
  is_open: number;
};

function queryTerms(text: string, limit: number) {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const unique = [...new Set(words.map((word) => word.slice(0, 40)))];

  return unique.slice(0, limit);
}

export function matchChannelTopics(
  sql: SqlClient.SqlClient,
  scope: ChannelScope,
  currentText: string,
  nearbyText: string,
  entries: readonly ChannelEntry[],
  allowFallback: boolean,
) {
  const primary = queryTerms(currentText, 36);
  const nearby = queryTerms(nearbyText, 48);
  const roots = [...new Set(entries.map((entry) => entry.thread_id || entry.message_id))];
  const authors = [...new Set(entries.flatMap((entry) => (entry.author_id ? [entry.author_id] : [])))];

  if (isSqlite(sql)) {
    const matches = (words: string[]) =>
      words.length
        ? sql`SELECT id,rank FROM slack_topics_search WHERE slack_topics_search MATCH ${words.map((word) => `"${word}"`).join(" OR ")}
          AND route_id=${scope.route_id} AND channel_id=${scope.channel_id}`
        : sql`SELECT NULL AS id,NULL AS rank WHERE false`;

    const rootMatch = sql`EXISTS (SELECT 1 FROM json_each(p.roots) WHERE value IN ${sql.in(roots)})`;

    return sql<SqliteTopicRow>`WITH direct_hits AS MATERIALIZED (${matches(primary)}), nearby_hits AS MATERIALIZED (${matches(nearby)})
      SELECT p.id,p.title,p.aliases,p.summary,p.is_open,p.source_ids,p.dependencies
      FROM slack_channel_topics p LEFT JOIN direct_hits d ON d.id=p.id LEFT JOIN nearby_hits n ON n.id=p.id
      WHERE p.route_id=${scope.route_id} AND p.channel_id=${scope.channel_id}
        AND (${rootMatch} OR d.id IS NOT NULL OR n.id IS NOT NULL OR (${allowFallback} AND p.is_open))
      ORDER BY (d.id IS NOT NULL) DESC, ${rootMatch} DESC, (n.id IS NOT NULL) DESC,
        EXISTS (SELECT 1 FROM json_each(p.authors) WHERE value IN ${sql.in(authors)}) DESC,
        p.is_open DESC, d.rank ASC NULLS LAST, n.rank ASC NULLS LAST,${slackTimeOrder(sql, sql`p.activity`)} DESC,p.id
      LIMIT 3`.pipe(
      withSqliteReadOffload(2_000),
      Effect.map((rows) =>
        rows.map((row) => ({
          ...row,
          aliases: readStrings(row.aliases),
          is_open: Boolean(row.is_open),
          source_ids: readStrings(row.source_ids),
          dependencies: readStrings(row.dependencies),
        })),
      ),
    );
  }

  return sql<ChannelTopic>`WITH q AS (
      SELECT to_tsquery('simple',nullif(${primary.join(" | ")},'')) AS current, to_tsquery('simple',nullif(${nearby.join(" | ")},'')) AS nearby
    )
    SELECT p.id,p.title,p.aliases,p.summary,p.is_open,p.source_ids,p.dependencies
    FROM slack_channel_topics p CROSS JOIN q WHERE route_id=${scope.route_id} AND channel_id=${scope.channel_id}
      AND (p.roots && ${textArray(sql, roots)} OR p.search @@ q.current OR p.search @@ q.nearby
        OR (${allowFallback} AND p.is_open))
    ORDER BY (p.search @@ q.current) DESC NULLS LAST,
      (p.roots && ${textArray(sql, roots)}) DESC,
      (p.search @@ q.nearby) DESC NULLS LAST,
      (p.authors && ${textArray(sql, authors)}) DESC,
      p.is_open DESC,
      ts_rank(p.search,q.current) DESC NULLS LAST,ts_rank(p.search,q.nearby) DESC NULLS LAST,p.activity DESC
    LIMIT 3`;
}
