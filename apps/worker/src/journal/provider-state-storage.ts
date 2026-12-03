import type { Database } from "bun:sqlite";

type Value = string | number;

export interface FieldStorage {
  readonly table: string;
  readonly columns: readonly string[];
  /** A presence-only row encodes the value 1. */
  readonly value?: string;
}

/** All identifiers come from the installed schema. Only bound parameters come from sessions. */
export function fieldStorage(db: Database, layout: FieldStorage) {
  const { table, columns, value } = layout;
  const where = columns.map((column) => `${column}=?`).join(" AND ");
  const fields = value ? [...columns, value] : columns;
  const put = `INSERT INTO ${table} (${fields.join(",")}) VALUES (${fields.map(() => "?").join(",")})`;
  const update = value ? `UPDATE SET ${value}=excluded.${value}` : "NOTHING";
  const set = db.query(`${put} ON CONFLICT DO ${update}`);
  const bind = db.query(`${put} ON CONFLICT DO NOTHING`);
  const read = db.query<{ value: Value }, string[]>(`SELECT ${value ?? "1"} AS value FROM ${table} WHERE ${where}`);
  const remove = db.query(`DELETE FROM ${table} WHERE ${where}`);
  const removeMatching = db.query(`DELETE FROM ${table} WHERE ${where} AND ${value ?? "1"}=?`);

  return {
    read: (scope: readonly string[]) => read.get(...scope)?.value,
    write: (scope: readonly string[], stored: Value, firstWins = false) => {
      if (!value && stored !== 1) throw new Error("A presence-only field stores 1");
      (firstWins ? bind : set).run(...scope, ...(value ? [stored] : []));
    },
    remove: (scope: readonly string[], expected?: Value) => {
      if (expected === undefined) remove.run(...scope);
      else removeMatching.run(...scope, expected);
    },
  };
}
