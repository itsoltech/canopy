import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSqliteSchema } from "../src/sqlite-schema/index.ts";
import { isImportedSqlite, publishImport, recordTarget } from "../src/sqlite-import/publication.ts";

const publicationModule = new URL("../src/sqlite-import/publication.ts", import.meta.url).href;
const schemaModule = new URL("../src/sqlite-schema/index.ts", import.meta.url).href;

for (const stage of ["copying", "linked"] as const) {
  test(`recovers an importer killed while ${stage} without replacing a published database`, async () => {
    const directory = mkdtempSync(join(tmpdir(), "canopy-import-restart-"));
    const path = join(directory, "canopy.db");

    const childScript = `
      import { Database } from "bun:sqlite";
      import { linkSync } from "node:fs";
      import { publishImport, recordTarget } from ${JSON.stringify(publicationModule)};
      import { createSqliteSchemaV1 } from ${JSON.stringify(schemaModule)};
      const [path,stage] = process.argv.slice(1);
      await publishImport(path,"fixture",async (staging,operation) => {
        const db=new Database(staging,{readwrite:true});
        if(stage==="copying") {
          db.exec("BEGIN; CREATE TABLE partial (payload BLOB); INSERT INTO partial VALUES (zeroblob(1000000))");
        } else {
          // A v1 binary published the data just before an update interrupted its receipt commit.
          createSqliteSchemaV1(db);
          recordTarget(db,operation);
          db.close();
          linkSync(staging,path);
        }
        process.exit(91);
      });
    `;

    try {
      const child = Bun.spawn([process.execPath, "-e", childScript, path, stage], { stdout: "ignore", stderr: "pipe" });
      const code = await child.exited;

      if (code !== 91) throw new Error(await new Response(child.stderr).text());
      expect(existsSync(path)).toBe(stage === "linked");
      const files = readdirSync(directory).sort();
      const contents = files.map((name) => readFileSync(join(directory, name)));
      expect(isImportedSqlite(path, undefined, true)).toBe(stage === "linked");
      expect(() => isImportedSqlite(path, crypto.randomUUID(), true)).toThrow("does not match the installation intent");
      expect(readdirSync(directory).sort()).toEqual(files);

      for (const [i, name] of files.entries())
        expect(readFileSync(join(directory, name)).equals(contents[i]!)).toBe(true);
      {
        using marker = new Database(path + ".postgres-import", { readonly: true });

        const row = marker
          .query<{ published: number; operation: string }, []>("SELECT published,operation FROM import_receipt")
          .get()!;

        expect(row.published).toBe(0);
        expect(existsSync(path + ".import-" + row.operation)).toBe(true);
      }

      expect(isImportedSqlite(path)).toBe(stage === "linked");

      if (stage === "copying") {
        await expect(publishImport(path, "another source", async () => {})).rejects.toThrow("previous import attempt");
        await publishImport(path, "fixture", async (staging, operation) => {
          expect(statSync(staging).size).toBe(0);
          using db = new Database(staging, { readwrite: true });
          createSqliteSchema(db);
          recordTarget(db, operation);
        });
      }

      expect(isImportedSqlite(path)).toBe(true);
      expect(readdirSync(directory).sort()).toEqual(["canopy.db", "canopy.db.postgres-import"]);
      rmSync(path);
      expect(() => isImportedSqlite(path)).toThrow("Previously imported SQLite database is missing");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

test("SQLite disk exhaustion rolls back the private target and permits a retry", async () => {
  const directory = mkdtempSync(join(tmpdir(), "canopy-import-full-"));
  const path = join(directory, "canopy.db");

  try {
    await expect(
      publishImport(path, "fixture", async (staging) => {
        using db = new Database(staging, { readwrite: true });
        db.run("PRAGMA max_page_count=2");
        db.run("CREATE TABLE payload(bytes BLOB)");
        db.run("INSERT INTO payload VALUES (zeroblob(65536))");
      }),
    ).rejects.toMatchObject({ code: "SQLITE_FULL" });
    expect(existsSync(path)).toBe(false);
    expect(isImportedSqlite(path)).toBe(false);
    await publishImport(path, "fixture", async (staging, operation) => {
      using db = new Database(staging, { readwrite: true });
      createSqliteSchema(db);
      recordTarget(db, operation);
    });
    expect(isImportedSqlite(path)).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("concurrent import cannot replace the first writer's staging file", async () => {
  const directory = mkdtempSync(join(tmpdir(), "canopy-import-busy-"));
  const path = join(directory, "canopy.db");
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();

  const writer = publishImport(path, "fixture", async (staging, operation) => {
    started.resolve();
    await release.promise;
    using db = new Database(staging, { readwrite: true });
    createSqliteSchema(db);
    recordTarget(db, operation);
  });

  try {
    await Promise.race([started.promise, writer]);
    await expect(
      publishImport(path, "fixture", async () => {
        throw new Error("Second writer reached the target");
      }),
    ).rejects.toMatchObject({ code: "SQLITE_BUSY" });
    expect(existsSync(path)).toBe(false);
    release.resolve();
    await writer;
    expect(isImportedSqlite(path)).toBe(true);
  } finally {
    release.resolve();

    try {
      await writer;
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});
