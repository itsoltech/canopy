import { afterAll, beforeAll, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { PermissionMode, Provider, ui } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";
import { SANDBOX_PROFILES_CAPABILITY } from "@canopy/domain/sandbox-profiles";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { SqlClient } from "effect/sql";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";

const rootPath = "/repo/creative";
const path = "./out/Scene A.creative.json";
const id = crypto.randomUUID();

const start = {
  kind: "start",
  revision: "a".repeat(32),
  rootIdentity: "b".repeat(64),
  recipe: { entry: "./src/index.ts", scale: 1 },
  trusted: true,
};

const actionJson = JSON.stringify(start);
const resultJson = JSON.stringify({ kind: "job", id, state: "rendering", changed: false });
let gw: ScriptedTestGateway;
let projectId: string;
let workspaceId: string;
let threadId: string;

const commands = () => gw.worker.commands.filter((c) => c.case === "creativeEdit");

beforeAll(async () => {
  gw = await startScriptedSqliteTestGateway({
    worker: {
      sandboxOffline: true,
      hello: {
        capabilities: [
          "thread_files_v1",
          "thread_exact_file_path_v1",
          "creative_edit_v1",
          "full_access",
          SANDBOX_PROFILES_CAPABILITY,
        ],
      },
    },
  });
  gw.worker.handlers.set("creativeEdit", (_, reply) => reply(true, { creativeEdit: { resultJson } }));
  projectId = (await gw.api.createProject({ name: "Creative" })).project!.id;
  workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath })).workspace!.id;
  threadId = (await gw.api.createThread({ projectId, workspaceId, provider: Provider.CODEX })).thread!.id;
}, 20_000);

afterAll(async () => gw?.close());

test("CreativeEdit sends the owner's exact manifest and authoritative cwd once without a turn or outbox", async () => {
  const before = commands().length;
  const request = { threadId, path, actionJson };
  const result = await gw.api.creativeEdit(request);
  expect(result.resultJson).toBe(resultJson);
  expect(commands().slice(before)).toMatchObject([{ value: { ...request, workspace: rootPath } }]);
  expect(
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`SELECT id FROM worker_commands WHERE kind='creativeEdit'
      UNION ALL SELECT id FROM turns WHERE thread_id=${threadId}`,
      ),
    ),
  ).toEqual([]);
});

test("CreativeEdit refuses forwarded calls, non-manifest paths, missing trust and older workers before dispatch", async () => {
  const before = commands().length;
  const request = { threadId, path, actionJson };

  const forwarded = remoteServe(uiHandlers(gw.core), gw.core)(
    ui.GatewayService.method.creativeEdit,
    create(ui.CreativeEditRequestSchema, request),
    new AbortController().signal,
  );

  expect(await forwarded[Symbol.asyncIterator]().next().catch(ConnectError.from)).toMatchObject({
    code: Code.PermissionDenied,
  });
  expect(
    await gw.api.creativeEdit({ ...request, threadId: qualifyId(threadId, "f".repeat(16)) }).catch(ConnectError.from),
  ).toMatchObject({ code: Code.FailedPrecondition, rawMessage: expect.stringContaining("another computer") });

  for (const invalid of ["out/main.creative.json", "./../main.creative.json", "./out/main.json"])
    expect(await gw.api.creativeEdit({ ...request, path: invalid }).catch(ConnectError.from)).toMatchObject({
      code: Code.InvalidArgument,
    });

  expect(
    await gw.api
      .creativeEdit({ ...request, actionJson: JSON.stringify({ ...start, trusted: false }) })
      .catch(ConnectError.from),
  ).toMatchObject({ code: Code.InvalidArgument });
  const hello = gw.core.link.connections.get(gw.workerId)!.hello;
  const original = hello.capabilities;

  try {
    hello.capabilities = original.filter((name) => name !== "creative_edit_v1");
    expect(await gw.api.creativeEdit(request).catch(ConnectError.from)).toMatchObject({ code: Code.Unimplemented });
    hello.capabilities = original.filter((name) => name !== "full_access");
    expect(await gw.api.creativeEdit(request).catch(ConnectError.from)).toMatchObject({
      code: Code.InvalidArgument,
      rawMessage: expect.stringContaining("Full access"),
    });
  } finally {
    hello.capabilities = original;
  }

  expect(commands()).toHaveLength(before);
});

test("a persisted transfer of the source folder blocks a Creative start but leaves job status available", async () => {
  const before = commands().length;
  const transferId = Bun.randomUUIDv7();
  const target = await gw.addWorker("target");

  // Just after a restart the transfer still owns the directory, without an in-process lock.
  await gw.runtime.runPromise(
    SqlClient.SqlClient.use(
      (sql) => sql`INSERT INTO thread_transfers(id,owner_user_id,thread_id,family,source_worker_id,target_worker_id,
        source_workspace_id,target_workspace_id,source_cwd,state)
        VALUES(${transferId},${gw.userId},${threadId},${JSON.stringify([threadId])},${gw.workerId},${target.workerId},
        ${workspaceId},${workspaceId},${rootPath + "/src"},'prepared')`,
    ),
  );

  try {
    expect(await gw.api.creativeEdit({ threadId, path, actionJson }).catch(ConnectError.from)).toMatchObject({
      rawMessage: expect.stringContaining("moving to another worker"),
    });
    expect(commands()).toHaveLength(before);
    const status = JSON.stringify({ kind: "status", id });
    await gw.api.creativeEdit({ threadId, path, actionJson: status });
    expect(commands().slice(before)).toMatchObject([{ value: { actionJson: status } }]);
  } finally {
    await gw.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => sql`DELETE FROM thread_transfers WHERE id=${transferId}`),
    );
  }
});

test("a named thread sandbox cannot be bypassed by confirming a Creative render", async () => {
  const profile = { id: Bun.randomUUIDv7(), name: "Offline", allowedDomains: [] };
  const { user } = await gw.api.getSettings({});
  await gw.api.updateUserSettings({ expectedVersion: user!.version, sandboxProfiles: { profiles: [profile] } });

  const { thread } = await gw.api.createThread({
    projectId,
    workspaceId,
    provider: Provider.CODEX,
    permissionMode: PermissionMode.FULL_AUTO,
    sandboxProfileId: profile.id,
  });

  const ready = await eventually(
    () => gw.api.getThread({ threadId: thread!.id }),
    ({ thread }) => thread?.status === "idle",
  );

  expect(ready.thread?.status).toBe("idle");

  const before = commands().length;
  expect(await gw.api.creativeEdit({ threadId: thread!.id, path, actionJson }).catch(ConnectError.from)).toMatchObject({
    code: Code.FailedPrecondition,
    rawMessage: expect.stringContaining("sandbox profile"),
  });
  expect(commands()).toHaveLength(before);
});
