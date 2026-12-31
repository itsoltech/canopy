import { expect, test } from "bun:test";
import { Effect } from "effect";
import { migrations } from "../src/index.ts";
import { POSTGRES_BASELINE_MIGRATION } from "../src/sqlite-schema/index.ts";
import { expectedSchemaMigrations } from "./support/migration-history.ts";

test("PostgreSQL migration history remains immutable through the SQLite import baseline", async () => {
  const loaded = await Effect.runPromise(migrations);
  expect(loaded.map(([id, name]) => `${id}_${name}`)).toEqual(expectedSchemaMigrations);
  expect(loaded.at(-1)?.[0]).toBe(POSTGRES_BASELINE_MIGRATION);
});
