import type { SQL } from "bun";
import { ImportError } from "./catalog.ts";

// A search_path is a comma-separated identifier list. PostgreSQL folds unquoted
// identifiers and doubles a quote inside a quoted name. $user expands per login.
function schemas(setting: string, role: string) {
  const names: string[] = [];
  const token = /\s*(?:"((?:[^"]|"")+)"|([a-zA-Z_][a-zA-Z0-9_$]*))\s*(,|$)/y;

  while (token.lastIndex < setting.length) {
    const match = token.exec(setting);

    if (!match) throw new ImportError("Cannot verify the legacy PostgreSQL role's search path");
    const name = match[1]?.replaceAll('""', '"') ?? match[2]?.toLowerCase();

    if (!name) throw new ImportError("Invalid legacy PostgreSQL search path");
    names.push(name === "$user" ? role : name);
  }

  return names;
}

/** ALTER ROLE ... IN DATABASE settings override role defaults, then database defaults.
 * SET ROLE does not apply login defaults and can require privileges the DB owner lacks. */
export async function verifyLegacyRole(source: SQL, role: string, serverDefault?: string) {
  const [row] = await source<{ path: string | null; switched: string | null }[]>`
    WITH settings AS (
      SELECT split_part(config,'=',1) AS parameter,substr(config,strpos(config,'=')+1) AS value,
        s.setrole<>0 AS per_role,s.setdatabase<>0 AS per_db
      FROM pg_db_role_setting s CROSS JOIN LATERAL unnest(s.setconfig) config
      WHERE s.setrole IN (0,(SELECT oid FROM pg_roles WHERE rolname=${role}))
        AND s.setdatabase IN (0,(SELECT oid FROM pg_database WHERE datname=current_database()))
    ) SELECT (SELECT value FROM settings WHERE parameter='search_path' ORDER BY per_role DESC,per_db DESC LIMIT 1) AS path,
      (SELECT value FROM settings WHERE parameter='role' ORDER BY per_role DESC,per_db DESC LIMIT 1) AS switched
      FROM pg_roles WHERE rolname=${role} AND rolcanlogin`;

  const path = row?.path ?? serverDefault;

  if (!row || !path || (row.switched && row.switched !== "none"))
    throw new ImportError("Cannot verify the legacy PostgreSQL login and its effective search path");

  const paths = JSON.stringify(schemas(path, role));

  const [bindings] = await source<{ ok: boolean }[]>`
    WITH visible AS (
      SELECT n.oid,n.nspname,p.ordinal FROM jsonb_array_elements_text(${paths}::jsonb) WITH ORDINALITY p(name,ordinal)
      JOIN pg_namespace n ON n.nspname=p.name WHERE has_schema_privilege(${role},n.oid,'USAGE')
    ), app AS (SELECT min(ordinal) AS ordinal FROM visible WHERE nspname='public')
    SELECT app.ordinal IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM visible v JOIN pg_class shadow ON shadow.relnamespace=v.oid
      JOIN pg_class original ON original.relnamespace='public'::regnamespace AND original.relname=shadow.relname
      WHERE v.ordinal<app.ordinal AND original.relkind IN ('r','p','f','m','v','S')
    ) AS ok FROM app`;

  if (!bindings?.ok) throw new ImportError("The legacy PostgreSQL role's search path shadows the Canopy public schema");
}
