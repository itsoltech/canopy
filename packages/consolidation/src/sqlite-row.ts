export const sqliteColumnValue = (field: string, type: string) => {
  if (type === "BLOB") return `CASE WHEN ${field} IS NOT NULL THEN lower(hex(${field})) END`;

  if (type === "REAL") return `CASE WHEN ${field} IS NOT NULL THEN printf('%!.26g',${field}) END`;

  return field;
};

export function sqliteObject(columns: readonly string[], values: readonly string[]) {
  return "json_object(" + columns.map((col, i) => "'" + col + "'," + values[i]).join(",") + ")";
}

export const extraProjectionTables = {
  config_items: ["owner_user_id", "kind", "local_id", "global_id"],
  computer_redirects: [
    "owner_user_id",
    "kind",
    "item_id",
    "from_node_id",
    "home_node_id",
    "home_name",
    "moved_at",
    "basis",
  ],
  consolidation_export_blockers: ["table_name", "item_key", "reason"],
  consolidation_export_secrets: ["table_name", "column_name", "source_key", "envelope_sha256"],
};
