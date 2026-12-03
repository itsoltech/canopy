import { SqlClient } from "effect/sql";
import { inactiveArchiveCandidates } from "./thread-inactivity-archive.ts";

export function readInactiveCandidates(owner: string) {
  return SqlClient.SqlClient.use((sql) => inactiveArchiveCandidates(sql, owner));
}
