import { SqlClient } from "effect/sql";
import { publishVisual, readVisual, type VisualPublication } from "./visuals.ts";

export function saveThreadVisual(input: VisualPublication) {
  return SqlClient.SqlClient.use((sql) => publishVisual(sql, input));
}

export function threadVisualVersion(owner: string, thread: string, visual: string, version: number) {
  return SqlClient.SqlClient.use((sql) => readVisual(sql, owner, thread, visual, version));
}
