import { runDatabase } from "../database-runner.ts";
import { jsonRows } from "../sql-values.ts";
import { databaseNow } from "../store/storage-sql.ts";
import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { matchesSourceOrigin, sourceGitHubAccount } from "@canopy/domain/source-access";
import { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { openGitHubSource, GitHubSource } from "./source-github.ts";
import { ConnectorStore } from "../connectors/store.ts";
import type { AgentEnvironment } from "./service.ts";
import { uuid } from "./composition.ts";
import { connectorId } from "../config-sync/connector-apply.ts";

export class SourceDatabase {
  constructor(readonly environment: AgentEnvironment) {}

  /** A version selected locally or by a linked computer may already contain the last candidate. */
  pendingUpdates() {
    const { db } = this.environment;

    return db.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const rows = yield* sql<{ id: string; name: string; version: string }>`
          SELECT s.id, s.definition->>'name' AS name, CAST(v.version AS TEXT) AS version
          FROM agent_skills s JOIN agent_skill_versions v ON v.skill_id = s.id AND v.owner_user_id = s.owner_user_id
            AND v.version = CAST((s.definition->>'version') AS BIGINT)
          WHERE s.owner_user_id = ${db.owner} AND s.definition->'source'->>'availableCommit' <> ''
            AND s.definition->'source'->>'availableCommit' <> v.source_commit
          ORDER BY s.created_at, s.id`;

        return rows.map((row) => create(ui.SkillUpdateSchema, { ...row, version: BigInt(row.version) }));
      }),
    );
  }

  access(source: ui.SkillSource, signal?: AbortSignal) {
    const account = sourceGitHubAccount(source.credentialAccountId);

    if (account) {
      const { github, userId } = this.environment.options;

      if (!github || github.owner !== userId)
        throw new ConnectError(
          "Open GitHub in Canopy on this computer to connect the source account.",
          Code.PermissionDenied,
        );

      return openGitHubSource(github, account, source, signal);
    }

    return this.authorization(source);
  }

  async confirm(source: ui.SkillSource, signal: AbortSignal) {
    const access = await this.access(source, signal);

    if (access instanceof GitHubSource) await access.confirm(source.commit, signal);
  }

  async authorization(source: ui.SkillSource): Promise<string> {
    if (!source.credentialAccountId) return "";

    if (!uuid(source.credentialAccountId))
      throw new ConnectError("Invalid connector account ID.", Code.InvalidArgument);
    const owner = this.environment.options.userId;

    // A source may arrive before its account; alias resolution also works after a later identity merge.
    const known = await this.environment.db.run(
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        Effect.flatMap(
          connectorId(sql, owner, source.credentialAccountId),
          (id) => sql`SELECT 1 FROM connector_accounts WHERE id=${id} AND owner_user_id=${owner}`,
        ),
      ),
    );

    if (!known.length)
      throw new ConnectError(
        "This source's connected account hasn't arrived on this computer. Wait for sharing to finish, then try again.",
        Code.FailedPrecondition,
      );

    // Store credentials are decrypted only inside the gateway. Only this closure returns the auth header.
    try {
      return await runDatabase(
        this.environment.options.runtime,
        ConnectorStore.use((connectors) =>
          Effect.gen(function* () {
            const account = yield* connectors.owned(owner, source.credentialAccountId);
            const sourceOrigin = new URL(source.url).origin;

            if (
              account.status !== "connected" ||
              !matchesSourceOrigin(sourceOrigin, account.connector_type, account.url)
            )
              return yield* Effect.fail(new Error("Source connector access denied."));
            const value = yield* connectors.credentials(account);

            const authorization =
              Object.entries(value.headers ?? {}).find(([name]) => name.toLowerCase() === "authorization")?.[1] ??
              (value.tokens?.access_token ? `Bearer ${value.tokens.access_token}` : "");

            if (!authorization || /[\r\n]/.test(authorization))
              return yield* Effect.fail(new Error("Source connector credentials unavailable."));

            return new URL(source.url).hostname === "github.com" && authorization.startsWith("Bearer ")
              ? `Basic ${Buffer.from(`x-access-token:${authorization.slice(7)}`).toString("base64")}`
              : authorization;
          }),
        ),
      );
    } catch {
      throw new ConnectError(
        "Source connector is unavailable, disconnected or belongs to a different origin or owner.",
        Code.PermissionDenied,
      );
    }
  }

  async save(preview: ui.SkillSourcePreview) {
    const owner = this.environment.options.userId;

    return this.environment.db.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            // Bounded durable cache; no artifacts or credentials in process logs.
            yield* sql`DELETE FROM agent_skill_source_previews WHERE id IN (
          SELECT id FROM agent_skill_source_previews WHERE owner_user_id = ${owner} ORDER BY expires_at DESC LIMIT 256 OFFSET 4)`;
            const json = JSON.stringify(toJson(ui.SkillSourcePreviewSchema, preview));
            yield* sql`INSERT INTO agent_skill_source_previews(id, owner_user_id, preview, expires_at)
          VALUES (${preview.id}, ${owner}, ${json}, ${new Date(preview.expiresAt)})`;
          }),
        );
      }),
    );
  }

  async load(id: string) {
    const owner = this.environment.options.userId;

    if (!uuid(id)) throw new ConnectError("Invalid preview ID.", Code.InvalidArgument);

    return this.environment.db.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const rows = yield* sql<{ preview: JsonValue }>`SELECT preview FROM agent_skill_source_previews
        WHERE id = ${id} AND owner_user_id = ${owner} AND expires_at > ${databaseNow(sql)}`.pipe(
          Effect.map(jsonRows(sql, "preview")),
        );

        if (!rows[0])
          return yield* Effect.fail(
            new ConnectError("Preview expired or not found. Resolve the source again.", Code.NotFound),
          );

        return fromJson(ui.SkillSourcePreviewSchema, rows[0].preview);
      }),
    );
  }
}

export const sourcePolicy = (source: ui.SkillSource, commit: string) =>
  create(ui.SkillSourceSchema, {
    ...source,
    commit,
    availableCommit: "",
    updatePreviewId: "",
    checkedAt: "",
    error: "",
  });
