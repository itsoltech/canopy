import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { create, type JsonValue } from "@bufbuild/protobuf";
import { computerLink, Provider, ui } from "@canopy/contracts";
import { skillDigest } from "@canopy/domain/skill-artifact";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDir } from "@canopy/testing";
import { SqlClient } from "effect/sql";
import { localBlob } from "../src/config-sync/environment-blobs.ts";
import { Layer, ManagedRuntime, Schema } from "effect";
import { createSqliteSchema } from "../../../packages/db/src/sqlite-schema/index.ts";
import { ComputerStore } from "../src/computers/store.ts";
import { ConfigSync } from "../src/config-sync/engine.ts";
import { wireItem } from "../src/config-sync/merge.ts";
import { emptyRecord } from "../src/config-sync/persistence.ts";
import { configRows } from "../src/config-sync/record-query.ts";
import { gatewayServices } from "../src/runtime.ts";
import { offerGatewayOnboarding } from "../src/store/gateway-onboarding.ts";
import { SettingsStore } from "../src/store/settings.ts";

const local = "a".repeat(64);
const peer = "b".repeat(64);

function update(kind: string, id: string, values: Record<string, JsonValue>, revision = 1) {
  const row = emptyRecord(kind, id);
  const hlc = `1900000000000.${revision}.${peer}`;
  row.fields = Object.fromEntries(Object.entries(values).map(([field, value]) => [field, { value, hlc, prev: "" }]));

  return wireItem(row);
}

function computer(owner: string, self = local, remote = peer) {
  const key = Buffer.alloc(32);
  const file = join(tempDir("canopy-config-materialization-"), "gateway.sqlite");
  {
    using db = new Database(file, { create: true });
    createSqliteSchema(db);
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'owner@example.test','Owner','user')").run(owner);
    db.query(
      "INSERT INTO computer_identity(owner_user_id,node_id,name,certificate,private_key) VALUES(?,?,'Local','cert',x'00')",
    ).run(owner, self);
    db.query(
      "INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint) VALUES(?,?,'Remote','cert','fp')",
    ).run(owner, remote);
    db.query("INSERT INTO config_clock(owner_user_id,revision) VALUES(?,9007199254740993)").run(owner);
  }

  const open = () => {
    const runtime = ManagedRuntime.make(gatewayServices(key).pipe(Layer.provideMerge(sqliteLayer(file))));

    return new ConfigSync(new ComputerStore(runtime, owner, key), {}, () => self);
  };

  return { file, open };
}

test("linked installations share explicit tips choices without publishing their initial defaults", async () => {
  const fresh = computer(crypto.randomUUID()).open();
  const existing = computer(crypto.randomUUID(), peer, local).open();
  const read = (sync: ConfigSync) => sync.store.run(SettingsStore.use((store) => store.user(sync.store.owner)));

  const save = async (sync: ConfigSync, change: Partial<ui.GeneralSettings>) => {
    const user = await read(sync);

    await sync.store.run(
      SettingsStore.use((store) =>
        store.updateUser({
          userId: sync.store.owner,
          expectedVersion: user.version,
          general: create(ui.GeneralSettingsSchema, { ...user.general, ...change }),
        }),
      ),
    );
  };

  const share = async (from: ConfigSync, to: ConfigSync) => {
    const rows = await from.store.run(
      SqlClient.SqlClient.use((sql) =>
        configRows(sql, sql`config_items WHERE owner_user_id=${from.store.owner} AND kind='settings'`),
      ),
    );

    const update = create(computerLink.ConfigUpdateSchema, { items: rows.map((row) => wireItem(row)) });
    await to.receive(from.self(), update, () => true);
  };

  try {
    await fresh.store.run(offerGatewayOnboarding("1.0.0", fresh.store.owner));
    await fresh.start();
    await existing.start();
    await save(fresh, { confirmDelete: false });
    await share(fresh, existing);
    expect((await read(existing)).general).toMatchObject({ confirmDelete: false, tipsAndExamples: false });
    await save(existing, { confirmArchive: true });
    await share(existing, fresh);
    expect((await read(fresh)).general).toMatchObject({ confirmArchive: true, tipsAndExamples: true });

    await save(existing, { tipsAndExamples: true });
    await share(existing, fresh);
    await save(fresh, { tipsAndExamples: false });
    await share(fresh, existing);
    expect((await read(existing)).general?.tipsAndExamples).toBe(false);
    await save(existing, { tipsAndExamples: true });
    await share(existing, fresh);
    expect((await read(fresh)).general?.tipsAndExamples).toBe(true);
  } finally {
    await fresh.store.runtime.dispose();
    await existing.store.runtime.dispose();
  }
});

test("an existing SQLite computer seeds its domain records and retains received configuration after restart", async () => {
  const owner = crypto.randomUUID();
  const worker = crypto.randomUUID();
  const project = crypto.randomUUID();
  const doc = crypto.randomUUID();
  const connector = crypto.randomUUID();
  const { file, open } = computer(owner);
  {
    using db = new Database(file);
    createSqliteSchema(db);
    db.query("INSERT INTO workers(id,name,credential_hash,owner_user_id) VALUES(?,'Worker','test',?)").run(
      worker,
      owner,
    );
    db.query("INSERT INTO worker_environments(worker_id,manual_tags) VALUES(?,'[\"assigned\"]')").run(worker);
    db.query(
      "UPDATE provider_instances SET custom_models='[\"custom-model\"]' WHERE harness='codex' AND id='native'",
    ).run();
  }

  let sync = open();

  try {
    await sync.start();

    const updateBatch = create(computerLink.ConfigUpdateSchema, {
      checkpoint: "initial",
      items: [
        update("instance", "codex:shared", {
          label: "Linked profile",
          kind: "native",
          allWorkers: false,
          custom: ["remote-model"],
        }),
        update("project", project, { name: "From peer", kind: "project", archived: false, origin: "" }),
        update("worktree_policy", "account", { cleanupInactiveDays: 23 }),
        update("connector", connector, {
          type: "custom",
          name: "Shared account",
          url: "https://example.test/mcp",
          transport: "http",
          authKind: "headers",
          projectAccess: { allProjects: false, projectIds: [project] },
          allBots: false,
        }),
        update("instruction", doc, {
          name: "Instructions",
          harness: "codex",
          platformHome: true,
          deviceHome: false,
          selector: { everyone: true },
          fragments: [{ id: "first", content: "Run the tests." }],
        }),
      ],
    });

    await sync.receive(peer, updateBatch, () => true);
    await sync.receive(
      peer,
      create(computerLink.ConfigUpdateSchema, {
        checkpoint: "second",
        items: [update("worktree_policy", "account", { cleanupInactiveDays: 25 }, 2)],
      }),
      () => true,
    );
    await sync.store.runtime.dispose();
    sync = open();
    await sync.start();
    using db = new Database(file, { readonly: true });
    expect(
      db
        .query(
          "SELECT label,all_workers,json_extract(custom_models,'$[0]') AS model FROM provider_instances WHERE harness='codex' AND id='shared' AND created_by=?",
        )
        .get(owner),
    ).toEqual({ label: "Linked profile", all_workers: 0, model: "remote-model" });
    expect(db.query("SELECT project_id FROM connector_project_grants WHERE account_id=?").all(connector)).toEqual([
      { project_id: project },
    ]);
    expect(db.query("SELECT name FROM projects WHERE id=? AND owner_user_id=?").get(project, owner)).toEqual({
      name: "From peer",
    });
    expect(
      db
        .query(
          "SELECT json_extract(settings,'$.cleanupInactiveDays') AS days FROM worktree_settings WHERE project_id IS NULL AND owner_user_id=?",
        )
        .all(owner),
    ).toEqual([{ days: 25 }]);
    expect(
      db
        .query(
          "SELECT json_extract(document,'$.fragments[0].content') AS content FROM instruction_documents WHERE id=? AND owner_user_id=?",
        )
        .get(doc, owner),
    ).toEqual({ content: "Run the tests." });
    expect(
      db
        .query(
          "SELECT json_extract(fields,'$.custom.value[0]') AS model,json_type(fields,'$.allWorkers.value') AS all_workers FROM config_items WHERE kind='instance' AND global_id='codex:native'",
        )
        .get(),
    ).toEqual({ model: "custom-model", all_workers: "true" });
    expect(
      db
        .query(
          "SELECT json_extract(fields,'$.tags.value[0]') AS tag,json_type(fields,'$.revoked.value') AS revoked FROM config_items WHERE kind='worker' AND global_id=?",
        )
        .get(worker),
    ).toEqual({ tag: "assigned", revoked: "false" });
    expect(
      db
        .query<{ revision: bigint }, [string]>("SELECT revision FROM config_clock WHERE owner_user_id=?")
        .safeIntegers(true)
        .get(owner)?.revision,
    ).toBeGreaterThan(9007199254740993n);
    expect(
      db.query("SELECT cursor FROM config_peer_cursors WHERE owner_user_id=? AND node_id=?").get(owner, peer),
    ).toEqual({ cursor: "second" });
  } finally {
    await sync.store.runtime.dispose();
  }
});

test("SQLite installs a linked plugin only after receiving its approved bytes and can serve the same artifact again", async () => {
  const owner = crypto.randomUUID();
  const marketplace = crypto.randomUUID();
  const plugin = crypto.randomUUID();
  const { file, open } = computer(owner);
  const sync = open();
  // Exact jsonb::text representation supplied by a linked PostgreSQL computer.
  const checksum = "3b50727a6886f734a5804004c20ceb228c8478319e23bb56f42377e78aafe0b0";

  const json =
    '{"name": "utility", "files": [{"path": ".claude-plugin/plugin.json", "content": "eyJuYW1lIjoidXRpbGl0eSJ9", "checksum": "343ccd5b11cf12c1f1f73931517f350e47274aeb1410c8d0ed5b7a6a23cbc9ae"}], "checksum": "' +
    checksum +
    '"}';

  const content = Buffer.from(json);
  const hash = skillDigest(content);
  const catalog = Buffer.from('[{"artifact": ' + json + "}]");
  const catalogHash = skillDigest(catalog);

  try {
    await sync.start();
    await sync.receive(
      peer,
      create(computerLink.ConfigUpdateSchema, {
        items: [
          update("marketplace", marketplace, {
            name: "Team",
            source: { url: "https://github.com/fixture/market.git", ref: "main", path: "", credentialAccountId: "" },
            catalog: { hash: catalogHash, commit: "original" },
          }),
          update("plugin", plugin, {
            marketplace,
            name: "utility",
            selected: hash,
            harnesses: ["claude"],
            selector: { everyone: true },
            platformHome: true,
            deviceHome: false,
            [`version.${hash}`]: { checksum, commit: "original" },
          }),
        ],
      }),
      () => true,
    );

    using db = new Database(file, { readonly: true });
    expect(db.query("SELECT 1 FROM agent_plugins WHERE id=?").get(plugin)).toBeNull();
    sync.fetchBlob = async (_peer, requested) => (requested === catalogHash ? catalog : Buffer.from("wrong checksum"));
    await sync.fetchMissing(peer);
    expect(db.query("SELECT 1 FROM agent_plugins WHERE id=?").get(plugin)).toBeNull();
    sync.fetchBlob = async (_peer, requested) => (requested === hash ? content : catalog);
    expect(await sync.fetchMissing(peer)).toBe(true);
    expect(
      db
        .query("SELECT json_extract(plugin,'$.assignment.artifact.checksum') AS checksum FROM agent_plugins WHERE id=?")
        .get(plugin),
    ).toEqual({ checksum });
    const bytes = await sync.store.runtime.runPromise(SqlClient.SqlClient.use((sql) => localBlob(sql, owner, hash)));
    expect(bytes && Buffer.from(bytes).equals(content)).toBe(true);
  } finally {
    await sync.store.runtime.dispose();
  }
});

test("providerLimits survive unrelated settings updates and round-trip through linked config sync", async () => {
  const owner = crypto.randomUUID();
  const { file, open } = computer(owner);
  const sync = open();

  try {
    await sync.start();

    const saved = await sync.store.runtime.runPromise(
      SettingsStore.use((store) =>
        store.updateUser({
          userId: owner,
          expectedVersion: 0n,
          providerLimits: create(ui.ProviderLimitsSettingsSchema, {
            providers: [
              {
                provider: Provider.CLAUDE,
                hiddenLimitKeys: ["five_hour"],
                indicatorMode: ui.ProviderLimitIndicatorMode.LIMIT,
                indicatorLimitKey: "seven_day",
                knownLabels: [{ key: "five_hour", label: "5-hour" }],
              },
            ],
          }),
        }),
      ),
    );

    expect(saved.settings.providerLimits?.providers).toHaveLength(1);

    // Updating another section without providerLimits preserves the saved rules.
    const preserved = await sync.store.runtime.runPromise(
      SettingsStore.use((store) =>
        store.updateUser({
          userId: owner,
          expectedVersion: saved.settings.version,
          general: create(ui.GeneralSettingsSchema, { confirmUnpin: true }),
        }),
      ),
    );

    expect(preserved.settings.providerLimits?.providers).toMatchObject([
      {
        provider: Provider.CLAUDE,
        hiddenLimitKeys: ["five_hour"],
        indicatorMode: ui.ProviderLimitIndicatorMode.LIMIT,
        indicatorLimitKey: "seven_day",
      },
    ]);

    const localHlc = (() => {
      using db = new Database(file, { readonly: true });
      const row = db.query<{ fields: string }, []>("SELECT fields FROM config_items WHERE kind='settings'").get()!;

      const fields = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Struct({ hlc: Schema.String })))(
        JSON.parse(row.fields),
      );

      return fields["providerLimits.providers"]!.hlc;
    })();

    // A concurrent peer edit records a choice conflict instead of silently overwriting local edits.
    await sync.receive(
      peer,
      create(computerLink.ConfigUpdateSchema, {
        checkpoint: "limits-conflict",
        items: [
          update(
            "settings",
            "account",
            {
              "providerLimits.providers": [
                {
                  provider: "PROVIDER_CODEX",
                  hiddenLimitKeys: ["five_hour"],
                  indicatorMode: "PROVIDER_LIMIT_INDICATOR_MODE_AUTO",
                  indicatorLimitKey: "",
                  knownLabels: [],
                },
              ],
            },
            1,
          ),
        ],
      }),
      () => true,
    );

    const afterConflict = await sync.store.runtime.runPromise(SettingsStore.use((store) => store.user(owner)));
    expect(afterConflict.providerLimits?.providers[0]?.provider).toBe(Provider.CLAUDE);

    // A causal peer edit (building on localHlc) replaces the local rules.
    const causalUpdate = emptyRecord("settings", "account");
    const peerHlc1 = `1900000000000.2.${peer}`;

    causalUpdate.fields["providerLimits.providers"] = {
      value: [
        {
          provider: "PROVIDER_ANTIGRAVITY",
          hiddenLimitKeys: ["antigravity_quota_aaaaaaaaaaaaaaaaaaaaaaaa"],
          indicatorMode: "PROVIDER_LIMIT_INDICATOR_MODE_AUTO",
          indicatorLimitKey: "",
          knownLabels: [{ key: "antigravity_quota_aaaaaaaaaaaaaaaaaaaaaaaa", label: "Other models" }],
        },
      ],
      hlc: peerHlc1,
      prev: localHlc,
      seen: [localHlc],
      edited: true,
    };

    await sync.receive(
      peer,
      create(computerLink.ConfigUpdateSchema, { checkpoint: "limits-1", items: [wireItem(causalUpdate)] }),
      () => true,
    );

    const synced = await sync.store.runtime.runPromise(SettingsStore.use((store) => store.user(owner)));
    expect(synced.providerLimits?.providers).toMatchObject([
      {
        provider: Provider.ANTIGRAVITY,
        hiddenLimitKeys: ["antigravity_quota_aaaaaaaaaaaaaaaaaaaaaaaa"],
        knownLabels: [{ key: "antigravity_quota_aaaaaaaaaaaaaaaaaaaaaaaa", label: "Other models" }],
      },
    ]);

    // Restoring defaults on a peer clears the local providerLimits list.
    const causalClear = emptyRecord("settings", "account");
    causalClear.fields["providerLimits.providers"] = {
      value: [],
      hlc: `1900000000000.3.${peer}`,
      prev: peerHlc1,
      seen: [peerHlc1],
      edited: true,
    };

    await sync.receive(
      peer,
      create(computerLink.ConfigUpdateSchema, { checkpoint: "limits-2", items: [wireItem(causalClear)] }),
      () => true,
    );

    const cleared = await sync.store.runtime.runPromise(SettingsStore.use((store) => store.user(owner)));
    expect(cleared.providerLimits?.providers).toEqual([]);
  } finally {
    await sync.store.runtime.dispose();
  }
});
