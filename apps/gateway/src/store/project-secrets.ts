import { rowLock } from "./storage-sql.ts";
import { jsonRows, wallTime, messageTimestamp } from "../sql-values.ts";
import type { JsonValue } from "@bufbuild/protobuf";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { PROJECT_SECRET_MAX_BYTES, PROJECT_SECRET_NAME_PATTERN } from "@canopy/domain";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { isUuid } from "./agent-bus-queries.ts";
import { Invalid, NotFound } from "./errors.ts";
import { envelopeKeyId } from "@canopy/db/secrets";
import type { SecretsKeyRing } from "./secrets-key-ring.ts";
import { projectCredentialContext } from "./secret-rotation.ts";
import { agentLogin, loginMetadata, loginValue, toUiLogin, writeLogin } from "./project-logins.ts";

type ProjectSecretMetadata = { name: string; updated_at: Date | string; kind: string; login: JsonValue | null };

function toProjectSecret(row: ProjectSecretMetadata) {
  return create(ui.ProjectSecretSchema, {
    name: row.name,
    updatedAt: messageTimestamp(row.updated_at),
    kind: row.kind,
    ...(row.kind === "login" && row.login !== null && { login: toUiLogin(loginMetadata(row.login)) }),
  });
}

function ownedProject(sql: SqlClient.SqlClient, owner: string, projectId: string) {
  return Effect.gen(function* () {
    if (!isUuid(projectId)) return yield* Effect.fail(new Invalid("invalid project ID"));

    const [project] = yield* sql<{ id: string }>`SELECT id FROM projects
      WHERE id=${projectId} AND owner_user_id=${owner} AND kind='project' AND archived_at IS NULL
      ${rowLock(sql, sql`FOR SHARE`)}`;

    if (!project) return yield* Effect.fail(new NotFound("project not found"));

    return project.id;
  });
}

function audit(sql: SqlClient.SqlClient, owner: string, projectId: string, name: string, action: string) {
  return sql`INSERT INTO audit_log(id,actor_user_id,action,target_type,target_id,details)
    VALUES (${Bun.randomUUIDv7()},${owner},${action},'project',${projectId},
      ${JSON.stringify({ name })})`;
}

function validateName(name: string) {
  return PROJECT_SECRET_NAME_PATTERN.test(name)
    ? Effect.void
    : Effect.fail(
        new Invalid(
          "use a secret name of up to 128 letters, digits or underscores, starting with a letter or underscore",
        ),
      );
}

export function projectSecretsStore(sql: SqlClient.SqlClient, ring: SecretsKeyRing) {
  return {
    listProjectSecrets: (owner: string, requestedId: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const projectId = yield* ownedProject(sql, owner, requestedId);

          const rows = yield* sql<ProjectSecretMetadata>`SELECT name,updated_at,'value' AS kind,NULL AS login
              FROM project_secrets WHERE project_id=${projectId}
            UNION ALL SELECT name,updated_at,'login',login FROM project_logins WHERE project_id=${projectId}
            ORDER BY name`.pipe(Effect.map(jsonRows(sql, "login")));

          return rows.map(toProjectSecret);
        }),
      ),
    putProjectSecret: (owner: string, requestedId: string, name: string, value: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* validateName(name);

          if (!value || Buffer.byteLength(value, "utf8") > PROJECT_SECRET_MAX_BYTES || value.includes("\0"))
            return yield* Effect.fail(new Invalid("provide a secret of 1–32768 bytes without NUL"));
          const projectId = yield* ownedProject(sql, owner, requestedId);

          const taken = yield* sql`SELECT 1 FROM project_logins WHERE project_id=${projectId} AND name=${name}`;

          if (taken.length) return yield* Effect.fail(new Invalid("a login already uses this name; edit the login"));
          const ciphertext = ring.seal(value, projectCredentialContext("project_secrets", projectId, name));

          const rows = yield* sql<ProjectSecretMetadata>`INSERT INTO project_secrets(project_id,name,ciphertext,key_id)
            VALUES (${projectId},${name},${ciphertext},${envelopeKeyId(ciphertext)})
            ON CONFLICT(project_id,name) DO UPDATE SET ciphertext=excluded.ciphertext, key_id=excluded.key_id,
              updated_at=${wallTime(sql)}
            RETURNING name,updated_at,'value' AS kind,NULL AS login`;

          yield* audit(sql, owner, projectId, name, "put_project_secret");

          return toProjectSecret(rows[0]!);
        }),
      ),
    putProjectLogin: (owner: string, request: ui.PutProjectLoginRequest) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const projectId = yield* ownedProject(sql, owner, request.projectId);

          const rows = yield* writeLogin(sql, ring, projectId, {
            name: request.name,
            login: request.login,
            password: request.password,
            setup: request.oneTimeCodeSetup,
          });

          yield* audit(sql, owner, projectId, request.name, "put_project_login");

          return toProjectSecret({ ...rows[0]!, kind: "login" });
        }),
      ),
    deleteProjectSecret: (owner: string, requestedId: string, name: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* validateName(name);
          const projectId = yield* ownedProject(sql, owner, requestedId);

          const secrets = yield* sql`DELETE FROM project_secrets
            WHERE project_id=${projectId} AND name=${name} RETURNING name`;

          const logins = yield* sql`DELETE FROM project_logins
            WHERE project_id=${projectId} AND name=${name} RETURNING name`;

          if (secrets.length) yield* audit(sql, owner, projectId, name, "delete_project_secret");

          if (logins.length) yield* audit(sql, owner, projectId, name, "delete_project_login");
        }),
      ),
    /** The owner's own fill in Browser Preview: the login of the thread's project, for its worker only. */
    projectLoginValue: (owner: string, threadId: string, name: string) =>
      sql<{ project_id: string; ciphertext: Uint8Array; login: JsonValue }>`SELECT s.project_id,s.ciphertext,s.login
        FROM project_logins s
        JOIN projects p ON p.id=s.project_id JOIN threads t ON t.project_id=p.id
        WHERE t.id=${threadId} AND t.owner_user_id=${owner} AND p.owner_user_id=t.owner_user_id AND t.provider<>'acp'
          AND p.kind='project' AND p.archived_at IS NULL AND s.name=${name}
          AND t.deleted_at IS NULL AND t.archived_at IS NULL AND t.moved_to IS NULL`.pipe(
        Effect.map(jsonRows(sql, "login")),
        Effect.map(([row]) => row && loginValue(ring, row.project_id, name, loginMetadata(row.login), row.ciphertext)),
      ),
    projectSecretNames: (owner: string, threadId: string) =>
      sql<{ name: string; kind: string; login: JsonValue | null }>`WITH credentials AS (
          SELECT project_id,name,'value' AS kind,NULL AS login FROM project_secrets
          UNION ALL SELECT project_id,name,'login',login FROM project_logins
        ) SELECT s.name,s.kind,s.login FROM credentials s
        JOIN projects p ON p.id=s.project_id JOIN threads t ON t.project_id=p.id
        WHERE t.id=${threadId} AND t.owner_user_id=${owner} AND p.owner_user_id=t.owner_user_id AND t.provider<>'acp'
          AND p.kind='project' AND p.archived_at IS NULL
          AND t.deleted_at IS NULL AND t.archived_at IS NULL AND t.moved_to IS NULL
        ORDER BY s.name`.pipe(
        Effect.map(jsonRows(sql, "login")),
        Effect.map((rows) => {
          const logins = rows.flatMap((row) =>
            row.kind === "login" && row.login !== null ? [agentLogin(row.name, loginMetadata(row.login))] : [],
          );

          return {
            names: rows.filter((row) => row.kind === "value").map((row) => row.name),
            ...(logins.length && {
              logins,
              logins_usage:
                "Sign in with agent_browser_fill_login and agent_browser_fill_one_time_code. Canopy enters the values on the login's websites; you never see the password. A login with outside_browser can also be requested with request_secret (project_secret set to its name) as a JSON file with username, password and websites.",
            }),
          };
        }),
      ),
  };
}
