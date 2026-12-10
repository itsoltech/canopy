import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Predicate } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { isSqlite } from "./storage-sql.ts";

const textLimit = 1024;
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export function activityTextPrefix(sql: SqlClient.SqlClient, text: Statement.Fragment) {
  // SQLite counts TEXT only up to NUL. The byte prefix retains any NUL and enough UTF-8 for 1024 code points.
  return isSqlite(sql)
    ? sql`substr(CAST(${text} AS BLOB), 1, ${textLimit * 4 + 1})`
    : sql`substr(${text}, 1, ${textLimit + 1})`;
}

export function activityMessage(id: string, role: string, createdAt: string, prefix: string | Uint8Array | null) {
  if (prefix === null) return create(ui.PluginActivityMessageSchema, { id, role, createdAt });

  const points = Array.from(Predicate.isString(prefix) ? prefix : decoder.decode(prefix));
  const textTruncated = points.length > textLimit;
  const text = textTruncated ? points.slice(0, textLimit).join("") : points.join("");

  return create(ui.PluginActivityMessageSchema, { id, role, createdAt, text, textTruncated });
}
