import { Database } from "bun:sqlite";
import { writeFileSync } from "node:fs";
import { registerSqliteSchemaFunctions } from "../../src/sqlite-schema/functions.ts";
import {
  createSqliteSchemaV1,
  createSqliteSchemaV2,
  createSqliteSchemaV3,
  SQLITE_SCHEMA_VERSION,
  sqliteV4,
  sqliteV5,
  sqliteV6,
  sqliteV7,
  sqliteV8,
  sqliteV9,
  sqliteV10,
  sqliteV11,
  sqliteV12,
  sqliteV13,
  sqliteV14,
  sqliteV15,
  sqliteV16,
  sqliteV17,
  sqliteV18,
  sqliteV19,
  sqliteV20,
  sqliteV21,
  sqliteV22,
  sqliteV23,
  sqliteV24,
  sqliteV25,
  sqliteV26,
  sqliteV27,
  sqliteV28,
  sqliteV29,
  sqliteV30,
  sqliteV31,
  sqliteV32,
  sqliteV33,
  sqliteV34,
  sqliteV35,
  sqliteV36,
  sqliteV37,
  sqliteV38,
  sqliteV39,
  sqliteV40,
  sqliteV41,
  sqliteV42,
  sqliteV43,
  sqliteV44,
  sqliteV45,
  sqliteV46,
  sqliteV47,
} from "../../src/sqlite-schema/index.ts";

const incrementalSteps: readonly [number, string][] = [
  [4, sqliteV4],
  [5, sqliteV5],
  [6, sqliteV6],
  [7, sqliteV7],
  [8, sqliteV8],
  [9, sqliteV9],
  [10, sqliteV10],
  [11, sqliteV11],
  [12, sqliteV12],
  [13, sqliteV13],
  [14, sqliteV14],
  [15, sqliteV15],
  [16, sqliteV16],
  [17, sqliteV17],
  [18, sqliteV18],
  [19, sqliteV19],
  [20, sqliteV20],
  [21, sqliteV21],
  [22, sqliteV22],
  [23, sqliteV23],
  [24, sqliteV24],
  [25, sqliteV25],
  [26, sqliteV26],
  [27, sqliteV27],
  [28, sqliteV28],
  [29, sqliteV29],
  [30, sqliteV30],
  [31, sqliteV31],
  [32, sqliteV32],
  [33, sqliteV33],
  [34, sqliteV34],
  [35, sqliteV35],
  [36, sqliteV36],
  [37, sqliteV37],
  [38, sqliteV38],
  [39, sqliteV39],
  [40, sqliteV40],
  [41, sqliteV41],
  [42, sqliteV42],
  [43, sqliteV43],
  [44, sqliteV44],
  [45, sqliteV45],
  [46, sqliteV46],
  [47, sqliteV47],
];

const compressedSnapshots = new Map<number, Uint8Array>();
let cursorDb: Database | undefined;
let cursorVersion = 0;

function snapshotBytes(version: number): Uint8Array {
  const cached = compressedSnapshots.get(version);

  if (cached) return Bun.zstdDecompressSync(cached);

  if (version === 1 || version === 2) {
    using db = new Database(":memory:");

    if (version === 1) createSqliteSchemaV1(db);
    else createSqliteSchemaV2(db);
    const bytes = db.serialize();
    compressedSnapshots.set(version, Bun.zstdCompressSync(bytes));

    return bytes;
  }

  if (version < 3 || version > SQLITE_SCHEMA_VERSION)
    throw new Error(`Unsupported SQLite schema snapshot version ${version}`);

  if (!cursorDb) {
    cursorDb = new Database(":memory:");
    createSqliteSchemaV3(cursorDb);
    cursorVersion = 3;
    compressedSnapshots.set(3, Bun.zstdCompressSync(cursorDb.serialize()));
  }

  let requestedBytes: Uint8Array | undefined;

  for (const [stepVersion, sql] of incrementalSteps) {
    if (stepVersion <= cursorVersion) continue;

    if (stepVersion > version) break;
    cursorDb.exec(sql);
    cursorDb.exec(`PRAGMA user_version=${stepVersion}`);
    cursorVersion = stepVersion;
    const bytes = cursorDb.serialize();
    compressedSnapshots.set(stepVersion, Bun.zstdCompressSync(bytes));

    if (stepVersion === version) requestedBytes = bytes;
  }

  if (cursorVersion === SQLITE_SCHEMA_VERSION) {
    cursorDb.close();
    cursorDb = undefined;
  }

  return requestedBytes ?? Bun.zstdDecompressSync(compressedSnapshots.get(version)!);
}

function configure(db: Database) {
  registerSqliteSchemaFunctions(db);
  db.exec("PRAGMA foreign_keys=ON");

  return db;
}

export function openSqliteSchemaSnapshot(version: number, options?: { readonly safeIntegers?: boolean }): Database {
  const db = Database.deserialize(snapshotBytes(version), { safeIntegers: options?.safeIntegers ?? false });

  return configure(db);
}

export function openSqliteSchemaFileSnapshot(
  path: string,
  version: number,
  options?: { readonly safeIntegers?: boolean },
): Database {
  writeFileSync(path, snapshotBytes(version));
  const db = new Database(path, { readwrite: true, safeIntegers: options?.safeIntegers ?? false });
  db.exec("PRAGMA journal_mode=WAL");

  return configure(db);
}
