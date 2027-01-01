import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { bootstrapSqlite, registerSqliteSchemaFunctions } from "@canopy/db/sqlite-bootstrap";
import { acquireSqliteLifecycle } from "@canopy/db/sqlite-lifecycle";
import { tempDir } from "@canopy/testing";
import { storageCli } from "../src/storage-cli.ts";

test("SQLite page inspection works online, but reclaim requires the matching offline installation and preserves live data", async () => {
  const file = join(tempDir("canopy-storage-"), "gateway.sqlite");
  const installationId = randomUUID();
  await bootstrapSqlite({ sqlitePath: file, installationId });
  const env = { CANOPY_SQLITE_PATH: file, CANOPY_SQLITE_EXPECTED_ID: installationId };
  const lines: string[] = [];
  const output = { out: (line: string) => lines.push(line), error: () => {} };
  const reclaim = ["reclaim", "--offline"];
  let size = 0;
  {
    using _lease = acquireSqliteLifecycle(file);
    using db = new Database(file);
    registerSqliteSchemaFunctions(db);
    const insert = db.query("INSERT INTO blobs(sha256,size_bytes,data) VALUES(?,?,?)");
    const small = Buffer.from("112233", "hex");
    const large = Buffer.alloc(2_097_152);
    insert.run(Bun.SHA256.hash(small, "hex"), small.length, small);
    insert.run(Bun.SHA256.hash(large, "hex"), large.length, large);
    db.query("DELETE FROM blobs WHERE size_bytes=?").run(large.length);

    const page = (key: "page_size" | "page_count" | "freelist_count") =>
      db.query<{ value: number }, []>(`SELECT ${key} AS value FROM pragma_${key}`).get()!.value;

    size = page("page_size") * page("page_count");
    const free = page("page_size") * page("freelist_count");
    expect(free).toBeGreaterThan(2_000_000);
    expect(await storageCli(["inspect", "--summary"], env, output)).toBe(0);
    expect(lines.pop()).toBe(
      JSON.stringify({ databaseBytes: String(size), freeBytes: String(free), usedBytes: String(size - free) }, null, 2),
    );
    expect(await storageCli(["inspect"], env, output)).toBe(0);
    expect(lines.pop()).toContain('"table": "blobs"');
    expect(await storageCli(reclaim, env, output)).toBe(1);
  }

  expect(await storageCli(reclaim, { ...env, CANOPY_SQLITE_EXPECTED_ID: randomUUID() }, output)).toBe(1);
  expect(await storageCli(["reclaim"], env, output)).toBe(64);
  expect(await storageCli(reclaim, env, output)).toBe(0);
  using reopened = new Database(file, { readonly: true });

  const after = reopened
    .query<{ bytes: number }, []>("SELECT page_size*page_count bytes FROM pragma_page_size, pragma_page_count")
    .get()!.bytes;

  expect(after).toBeLessThan(size - 2_000_000);
  expect(lines.at(-1)).toContain(`"databaseBytes": "${size}"`);
  expect(lines.at(-1)).toContain(`"databaseBytes": "${after}"`);
  expect(reopened.query("SELECT hex(data) AS content FROM blobs").all()).toEqual([{ content: "112233" }]);
});
