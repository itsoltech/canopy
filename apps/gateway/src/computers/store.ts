import { runDatabase } from "../database-runner.ts";
import { computerQuery, type ComputerColumns, type ComputerQuery, type ComputerDialect } from "./storage.ts";
import { rowLock, databaseNow, isSqlite, secondsFromNow } from "../store/storage-sql.ts";
import { hostname } from "node:os";
import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { Code, ConnectError } from "@connectrpc/connect";
import { computerLink as link } from "@canopy/contracts";
import { create } from "@bufbuild/protobuf";
import type { ComputerActions, ComputerDatabaseRuntime, ComputerServices } from "./ports.ts";
import { encryptSecret, decryptSecret } from "@canopy/db/secrets";
import {
  certificateIdentity,
  computerName,
  generateIdentity,
  hash,
  linkAddress,
} from "@canopy/transport/computer-identity";
import { ROUTE_ORDER } from "./routes.ts";
import { COMPUTER_CAPABILITY_LIMIT } from "./hello.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import type { DatabaseFamily } from "@canopy/domain/diagnostics";

export type IdentityRow = {
  node_id: string;
  name: string;
  certificate: string;
  private_key: Uint8Array;
  lan_discovery: boolean;
};

export type PeerRow = {
  node_id: string;
  name: string;
  display_name: string;
  addresses: string[];
  certificate: string;
  fingerprint: string;
  linked_at: Date;
  app_version: string;
  min_protocol: number;
  max_protocol: number;
  status: string;
  status_since: Date;
  last_seen: Date | null;
  update_node_id: string;
  capabilities: string[];
  via_node_id: string | null;
  relay_role: string;
  relay_revision: string;
  share_config: boolean;
  peer_share_config: boolean;
  share_config_revision: string;
  peer_share_config_revision: string;
};

// A peer's addresses are its routes in the order connecting tries them (stage 6).
const peerColumns: ComputerColumns = {
  json: ["addresses", "capabilities"],
  flags: ["share_config", "peer_share_config"],
  dates: ["linked_at", "status_since", "last_seen"],
};

const peersSelect = (
  d: ComputerDialect,
) => `SELECT p.node_id,p.name,p.display_name,p.certificate,p.fingerprint,p.linked_at,
  p.app_version,p.min_protocol,p.max_protocol,p.status,p.status_since,p.last_seen,p.update_node_id,p.capabilities,p.via_node_id,p.relay_role,
  CAST(p.relay_revision AS text) AS relay_revision,p.share_config,p.peer_share_config,
  CAST(p.share_config_revision AS text) AS share_config_revision,CAST(p.peer_share_config_revision AS text) AS peer_share_config_revision,
  (SELECT ${d.sqlite ? "json_group_array(address)" : "coalesce(json_agg(address),'[]')"} FROM
   (SELECT address FROM computer_routes r WHERE r.owner_user_id=p.owner_user_id AND r.node_id=p.node_id ORDER BY ${ROUTE_ORDER}) AS ordered_routes)
  AS addresses FROM computer_peers p WHERE p.owner_user_id=$1`;

export class ComputerStore {
  constructor(
    readonly runtime: ComputerDatabaseRuntime,
    readonly owner: string,
    readonly key: Buffer,
  ) {}
  actions?: ComputerActions;

  /** Preserve the request's SQL connection when peer/config lookups run during linked agent admission. */
  run<A, E>(effect: Effect.Effect<A, E, ComputerServices>): Promise<A> {
    return this.actions ? this.actions.run(effect) : runDatabase(this.runtime, effect);
  }
  query<A extends object>(
    text: string,
    params: unknown[] = [],
    family: DatabaseFamily = "computers.store",
    columns?: ComputerColumns,
  ) {
    return this.dialectQuery<A>(text, params, family, columns);
  }
  dialectQuery<A extends object>(
    text: ComputerQuery,
    params: unknown[] = [],
    family: DatabaseFamily = "computers.store",
    columns?: ComputerColumns,
  ) {
    return this.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* computerQuery<A>(sql, text, params, columns);
      }).pipe(queryFamily(family), queryRpc),
    );
  }
  /** A gateway that runs no link service shows its saved partners as inactive. */
  deactivatePeers() {
    return runDatabase(
      this.runtime,
      SqlClient.SqlClient.use(
        (sql) =>
          sql`UPDATE computer_peers SET status='inactive', status_since=${databaseNow(sql)}
        WHERE owner_user_id=${this.owner} AND status<>'inactive'`,
      ),
    );
  }
  async identity() {
    let row = (
      await this.query<IdentityRow>("SELECT * FROM computer_identity WHERE owner_user_id = $1", [this.owner])
    )[0];

    if (!row) {
      const identity = await generateIdentity();
      await this.query(
        "INSERT INTO computer_identity (owner_user_id, node_id, name, certificate, private_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
        [
          this.owner,
          identity.nodeId,
          computerName(hostname()),
          identity.certificate,
          encryptSecret(this.key, identity.privateKey),
        ],
      );
      row = (
        await this.query<IdentityRow>("SELECT * FROM computer_identity WHERE owner_user_id = $1", [this.owner])
      )[0];
    }

    if (!row) throw new Error("This gateway belongs to another owner");

    return {
      ...row,
      lan_discovery: Boolean(row.lan_discovery),
      privateKey: decryptSecret(this.key, row.private_key),
      ...certificateIdentity(row.certificate),
    };
  }
  computers() {
    return this.dialectQuery<PeerRow>(
      (d) => `${peersSelect(d)} ORDER BY p.linked_at`,
      [this.owner],
      undefined,
      peerColumns,
    );
  }
  /** Routing needs only the matching node id. A second result makes the suffix ambiguous. */
  matchingHomes(ref: string) {
    return this.query<Pick<PeerRow, "node_id">>(
      `SELECT node_id FROM computer_peers WHERE owner_user_id=$1 AND relay_role<>'origin'
       AND substr(node_id,1,$3)=$2 LIMIT 2`,
      [this.owner, ref, ref.length],
    );
  }
  async hasPeer(nodeId: string) {
    const rows = await this.query(
      "SELECT 1 FROM computer_peers WHERE owner_user_id=$1 AND node_id=$2 AND via_node_id IS NULL",
      [this.owner, nodeId],
    );

    return rows.length > 0;
  }
  async computer(nodeId: string) {
    return (
      await this.dialectQuery<PeerRow>(
        (d) => `${peersSelect(d)} AND p.node_id=$2`,
        [this.owner, nodeId],
        undefined,
        peerColumns,
      )
    )[0];
  }
  peers() {
    return this.dialectQuery<PeerRow>(
      (d) => `${peersSelect(d)} AND p.via_node_id IS NULL ORDER BY p.linked_at`,
      [this.owner],
      undefined,
      peerColumns,
    );
  }
  async peer(nodeId: string) {
    return (
      await this.dialectQuery<PeerRow>(
        (d) => `${peersSelect(d)} AND p.node_id=$2 AND p.via_node_id IS NULL`,
        [this.owner, nodeId],
        undefined,
        peerColumns,
      )
    )[0];
  }
  async invitation(fingerprint: string, addresses: string[], shareConfig = true) {
    const id = crypto.randomUUID();
    const secret = randomBytes(16).toString("hex");
    // A new code revokes all outstanding invitations. No plaintext is persisted.
    const { owner } = this;
    await runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`SELECT singleton FROM computer_identity WHERE owner_user_id=${owner} ${rowLock(sql)}`;
            yield* sql`DELETE FROM computer_pairings WHERE owner_user_id=${owner}`;
            yield* sql`INSERT INTO computer_pairings (id,owner_user_id,secret_hash,expires_at,share_config) VALUES (${id},${owner},${hash(secret)},${secondsFromNow(sql, 600)},${shareConfig})`;
          }),
        );
      }).pipe(queryFamily("computers.store"), queryRpc),
    );

    return {
      id,
      code: `${fingerprint}${secret}`.match(/.{8}/g)!.join("-"),
      expiresAtMs: BigInt(Date.now() + 600_000),
      addresses,
    };
  }
  async pair(secret: string, input: link.NodeHello, certificate: string, peerShareConfig = true) {
    const identity = certificateIdentity(certificate);
    const hello = this.validateHello(input, identity.nodeId);
    const { owner } = this;

    // Commit failed attempts as well as successful exchanges. Locks serialize revoke/replay.
    const result = await runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const clock = isSqlite(sql) ? databaseNow(sql) : sql`clock_timestamp()`;

            const previousMinute = isSqlite(sql)
              ? secondsFromNow(sql, -60)
              : sql`clock_timestamp()-interval '1 minute'`;

            const budget = yield* sql<{ attempts: number }>`UPDATE computer_pairing_budget SET
          attempts=CASE WHEN window_start < ${previousMinute} THEN 1 ELSE attempts+1 END,
          window_start=CASE WHEN window_start < ${previousMinute} THEN ${clock} ELSE window_start END RETURNING attempts`;

            if (budget[0]!.attempts > 30) return "limited";
            yield* sql`UPDATE computer_pairings SET attempts=attempts+1 WHERE owner_user_id=${owner} AND used_at IS NULL AND revoked_at IS NULL`;

            const rows = yield* sql<{
              share_config: boolean;
            }>`UPDATE computer_pairings SET used_at=${clock} WHERE owner_user_id=${owner}
          AND secret_hash=${hash(secret)} AND expires_at>${clock} AND used_at IS NULL AND revoked_at IS NULL AND attempts<=10 RETURNING share_config`;

            if (!rows.length) return "invalid";
            yield* sql`INSERT INTO computer_peers (owner_user_id,node_id,name,certificate,fingerprint,app_version,min_protocol,max_protocol)
          VALUES (${owner},${identity.nodeId},${hello.name},${identity.certificate},${identity.fingerprint},${hello.appVersion},${hello.minProtocol},${hello.maxProtocol})
          ON CONFLICT (owner_user_id,node_id) DO UPDATE SET name=excluded.name,certificate=excluded.certificate,
          fingerprint=excluded.fingerprint,linked_at=${databaseNow(sql)},app_version=excluded.app_version,min_protocol=excluded.min_protocol,max_protocol=excluded.max_protocol,via_node_id=NULL,relay_role=''`;
            yield* sql`UPDATE computer_peers SET share_config=${rows[0]!.share_config},peer_share_config=${peerShareConfig},
              share_config_revision=0,peer_share_config_revision=0 WHERE owner_user_id=${owner} AND node_id=${identity.nodeId}`;

            for (const address of new Set(hello.addresses))
              yield* sql`INSERT INTO computer_routes (owner_user_id,node_id,address,source)
          VALUES (${owner},${identity.nodeId},${address},'announced') ON CONFLICT DO NOTHING`;
            yield* sql`DELETE FROM computer_revocations WHERE owner_user_id=${owner} AND node_id=${identity.nodeId}`;

            return "ok";
          }),
        );
      }).pipe(queryFamily("computers.store"), queryRpc),
    );

    if (result !== "ok")
      throw new ConnectError(
        result === "limited"
          ? "Too many pairing attempts. Try again in one minute."
          : "Pairing code is invalid, expired, revoked, exhausted or already used",
        result === "limited" ? Code.ResourceExhausted : Code.Unauthenticated,
      );
  }
  validateHello(hello: link.NodeHello, nodeId: string) {
    if (hello.nodeId !== nodeId || hello.appVersion.length > 100 || hello.addresses.length > 16)
      throw new ConnectError("Invalid computer identity", Code.Unauthenticated);

    if (hello.capabilities.length + hello.additionalCapabilities.length > COMPUTER_CAPABILITY_LIMIT)
      throw new ConnectError("Too many computer capabilities", Code.InvalidArgument);
    computerName(hello.name);

    for (const address of hello.addresses) linkAddress(address);

    return create(link.NodeHelloSchema, {
      ...hello,
      capabilities: [...hello.capabilities, ...hello.additionalCapabilities],
      additionalCapabilities: [],
    });
  }
  /** The address entered for pairing is a manual route that just worked; the partner's own addresses are announced. */
  async remember(input: link.NodeHello, certificate: string, address: string, latencyMs: number) {
    const identity = certificateIdentity(certificate);
    const hello = this.validateHello(input, identity.nodeId);
    const { owner } = this;
    await runDatabase(
      this.runtime,
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            yield* computerQuery(
              sql,
              (
                d,
              ) => `INSERT INTO computer_peers (owner_user_id,node_id,name,certificate,fingerprint,app_version,min_protocol,max_protocol)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (owner_user_id,node_id) DO UPDATE SET
      name=excluded.name,certificate=excluded.certificate,fingerprint=excluded.fingerprint,linked_at=${d.now},
      app_version=excluded.app_version,min_protocol=excluded.min_protocol,max_protocol=excluded.max_protocol,via_node_id=NULL,relay_role=''`,
              [
                owner,
                identity.nodeId,
                hello.name,
                identity.certificate,
                identity.fingerprint,
                hello.appVersion,
                hello.minProtocol,
                hello.maxProtocol,
              ],
            );
            yield* computerQuery(
              sql,
              (
                d,
              ) => `INSERT INTO computer_routes (owner_user_id,node_id,address,source,last_success,latency_ms) VALUES ($1,$2,$3,'manual',${d.now},$4)
      ON CONFLICT (owner_user_id,node_id,address) DO UPDATE SET source='manual',last_success=${d.now},latency_ms=excluded.latency_ms`,
              [owner, identity.nodeId, address, Math.round(latencyMs)],
            );
            yield* computerQuery(
              sql,
              (d) =>
                `INSERT INTO computer_routes (owner_user_id,node_id,address,source) SELECT $1,$2,value,'announced' FROM (${d.set(3, "text")}) AS routes WHERE true ON CONFLICT DO NOTHING`,
              [owner, identity.nodeId, [...new Set(hello.addresses)]],
            );
            yield* computerQuery(sql, "DELETE FROM computer_revocations WHERE owner_user_id=$1 AND node_id=$2", [
              owner,
              identity.nodeId,
            ]);
          }),
        ),
      ).pipe(queryFamily("computers.store"), queryRpc),
    );
  }
  async remove(nodeId: string, revoke: boolean) {
    const { owner } = this;
    await runDatabase(
      this.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`DELETE FROM computer_peers WHERE owner_user_id=${owner} AND node_id=${nodeId}`;

            if (revoke)
              yield* sql`INSERT INTO computer_revocations (owner_user_id,node_id) VALUES (${owner},${nodeId}) ON CONFLICT DO NOTHING`;
          }),
        );
      }).pipe(queryFamily("computers.store"), queryRpc),
    );
  }
  async status(nodeId: string, status: string, updateNodeId = "", at = new Date()) {
    await this.dialectQuery(
      (
        d,
      ) => `UPDATE computer_peers SET status=$3, status_since=CASE WHEN status<>$3 THEN ${d.sqlite ? "$5" : "$5::timestamptz"} ELSE status_since END,
      last_seen=CASE WHEN $3 IN ('connected','needs_update','updating','restarting','sleeping','shutting_down') THEN ${d.sqlite ? "$5" : "$5::timestamptz"} ELSE last_seen END,
      update_node_id=$4 WHERE owner_user_id=$1 AND node_id=$2`,
      [this.owner, nodeId, status, updateNodeId, at],
    );
  }
}
