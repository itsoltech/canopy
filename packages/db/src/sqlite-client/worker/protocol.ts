import type { SQLQueryBindings } from "bun:sqlite";
import type { SqlConnection } from "effect/sql";

export type Query = {
  kind: "query";
  sql: string;
  params: SQLQueryBindings[];
  values: boolean;
  cached: boolean;
  safe: boolean;
};

export type Command =
  | { kind: "open"; path: string; library: string; flag: Int32Array<SharedArrayBuffer> }
  | { kind: "begin" | "release" | "close" }
  | Query;

export type Reply =
  | { kind: "ready"; sourceId: string }
  | { kind: "ok" }
  | { kind: "rows"; rows: SqlConnection.Row[] }
  | { kind: "values"; values: unknown[][] }
  | { kind: "error"; message: string; code?: string };
