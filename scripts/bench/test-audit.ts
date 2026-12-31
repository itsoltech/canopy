import { Effect, Layer } from "effect";
import { type SqlClient, type SqlError, Statement } from "effect/sql";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { normalizedSql, sqlSourceIndex } from "./sql-inventory.ts";

/** Opt-in diagnostic tests only. Never persist SQL, bindings, raw plan detail or returned values. */
export async function testAudit<Services>(
  database: Layer.Layer<SqlClient.SqlClient | Services, SqlError.SqlError>,
  directory: string,
) {
  const sources = await sqlSourceIndex();
  const plans: object[] = [];
  const seen = new Set<string>();
  let enabled = false;

  const capture: Statement.Transformer = (statement, sql) => {
    if (!enabled) return Effect.succeed(statement);
    const [text, params] = statement.compile();

    if (seen.has(text) || !/^\s*(?:--[^\n]*\n\s*)*(?:SELECT|WITH|INSERT|UPDATE|DELETE)\b/i.test(text))
      return Effect.succeed(statement);
    seen.add(text);

    const metadata = {
      fingerprint: createHash("sha256").update(text).digest("hex").slice(0, 16),
      sources: sources.get(normalizedSql(text)) ?? [],
    };

    // Finalize even empty plans so an explained write cannot hold the transaction open.
    return sql.unsafe<{ detail: string }>("EXPLAIN QUERY PLAN " + text, params).unprepared.pipe(
      Effect.provideService(Statement.CurrentTransformer, undefined),
      Effect.match({
        onFailure: (error) => plans.push({ ...metadata, error: error.reason._tag }),
        onSuccess: (rows) =>
          plans.push({
            ...metadata,
            scans: rows.filter(({ detail }) => detail.startsWith("SCAN ")).length,
            searches: rows.filter(({ detail }) => detail.startsWith("SEARCH ")).length,
          }),
      }),
      Effect.as(statement),
    );
  };

  return {
    layer: Layer.merge(database, Layer.succeed(Statement.CurrentTransformer, capture)),
    start: () => {
      enabled = true;
    },
    flush: () =>
      Bun.write(
        join(directory, `${Bun.randomUUIDv7()}.json`),
        JSON.stringify({
          method:
            "SQLite EXPLAIN QUERY PLAN before each distinct statement in integration fixtures. Template matches identify possible source locations. No statement is replayed.",
          plans,
        }),
      ),
  };
}
