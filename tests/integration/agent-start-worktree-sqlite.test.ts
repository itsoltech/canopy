import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { computerLink, Provider, ui } from "@canopy/contracts";
import { qualifyId } from "@canopy/domain/computers";
import { THREAD_WORKTREE_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import { tempDir } from "@canopy/testing";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { linkedComputers } from "./support/computers.ts";
import { sqliteWorktreeFixture } from "./support/worktrees.ts";

describe("SQLite admission of agent worktrees", () => {
  const dir = tempDir("canopy-agent-admission-");
  let fixture: Awaited<ReturnType<typeof sqliteWorktreeFixture>>;
  let computers: ReturnType<typeof linkedComputers>;
  let node: string;

  beforeAll(async () => {
    fixture = await sqliteWorktreeFixture(dir, {
      role: "desktop",
      capabilities: [THREAD_WORKTREE_SWITCH_CAPABILITY],
    });
    const { gw } = fixture;
    const store = new ComputerStore(gw.runtime, gw.userId, gw.secretsKey);
    computers = linkedComputers({ core: gw.core, store, host: "127.0.0.1" });
    gw.core.computers = computers;
    gw.core.network = computers.options.network;
    await computers.start();
    node = await rememberPeer();
  }, 30_000);

  afterAll(async () => {
    await computers?.close();
    await fixture?.close();
  });

  async function rememberPeer() {
    const peer = await generateIdentity();

    await computers.store.remember(
      create(computerLink.NodeHelloSchema, { nodeId: peer.nodeId, name: "Remote home" }),
      peer.certificate,
      "https://127.0.0.1:1",
      1,
    );

    return peer.nodeId;
  }

  function observePreparation(afterCreate: (path: string) => Promise<void>) {
    const { gw, workerId } = fixture;
    const link = gw.core.link.connections.get(workerId)!;
    const send = link.sendCommand.bind(link);

    return spyOn(link, "sendCommand").mockImplementation(async (...args) => {
      const kind = args[0].case;

      if (kind === "createWorktree" || kind === "listGitRefs" || kind === "removeWorktree")
        expect(
          gw.core[coreState].actions.defer(() => {}),
          kind,
        ).toBe(false);
      const ack = await send(...args);

      if (kind === "createWorktree" && ack.worktree) await afterCreate(ack.worktree.path);

      return ack;
    });
  }

  function linkedCall(operation: "spawn" | "start_thread") {
    const { workspace, workerId, project } = fixture;
    const title = `Remote ${operation} task`;
    const prompt = "Read the README.";

    const args =
      operation === "start_thread"
        ? {
            title,
            prompt,
            workspace: workspace.id,
            worker: workerId,
            notify: false,
            permission_mode: "ask",
            workspace_mode: "new_worktree",
            base_ref: "main",
          }
        : {
            request: {
              projectId: project.id,
              workspaceId: workspace.id,
              title,
              provider: Provider.CODEX,
              initialMessage: prompt,
              workspaceMode: ui.WorkspaceMode.NEW_WORKTREE,
              baseRef: "main",
            },
            notify: false,
          };

    return create(computerLink.LinkedAgentCallSchema, {
      operation,
      actorKind: "thread",
      actorId: Bun.randomUUIDv7(),
      callId: Bun.randomUUIDv7(),
      hops: 1,
      sender: { title: "Remote parent", provider: Provider.CODEX },
      argumentsJson: JSON.stringify(args),
    });
  }

  test("a source permission change before checkout acknowledgement refuses admission and removes the checkout", async () => {
    const caller = await fixture.tree();

    const args = {
      title: "Local task",
      prompt: "Read the README.",
      workspace_mode: "new_worktree",
      base_ref: "main",
      notify: false,
    };

    let path = "";

    const observed = observePreparation(async (created) => {
      path = created;
      await fixture.sql(
        (sql) =>
          sql`UPDATE threads SET settings=json_set(settings,'$.permissionMode','READ_ONLY') WHERE id=${caller.id}`,
      );
    });

    try {
      const id = Bun.randomUUIDv7();
      const invoke = () => fixture.callTool(caller.id, args, id, { toolName: "start_thread" });
      const result = await invoke();
      expect(result.isError).toBe(true);
      expect(result.content).toContain("source permissions changed");
      expect(path).toBeTruthy();
      expect(existsSync(path)).toBe(false);
      expect(
        await fixture.sql((sql) => sql`SELECT id FROM worktrees WHERE path=${path} AND removed_at IS NOT NULL`),
      ).toHaveLength(1);
      expect(await fixture.sql((sql) => sql`SELECT id FROM threads WHERE title=${args.title}`)).toHaveLength(0);
      expect(await invoke()).toEqual(result);
    } finally {
      observed.mockRestore();
    }
  }, 20_000);

  test("concurrent linked deliveries share one admitted checkout, turn and receipt", async () => {
    const call = linkedCall("start_thread");
    const receive = () => fixture.gw.core.linkedAgents.receive(node, call);
    const prepared = Promise.withResolvers<string>();
    const resume = Promise.withResolvers<void>();
    let attempts = 0;

    const observed = observePreparation(async (path) => {
      attempts++;

      if (attempts === 1) {
        prepared.resolve(path);
        await resume.promise;
      }
    });

    const first = receive();

    try {
      const path = await Promise.race([
        prepared.promise,
        first.then(() => {
          throw new Error("Missing worktree preparation");
        }),
      ]);

      const winner = await receive();
      resume.resolve();
      expect(await first).toEqual(winner);
      expect(await receive()).toEqual(winner);
      expect(attempts).toBe(2);
      expect(existsSync(path)).toBe(true);
      expect(
        await fixture.sql(
          (sql) =>
            sql`SELECT t.id FROM threads t JOIN turns u ON u.thread_id=t.id JOIN computer_agent_calls c ON c.target_turn_id=u.id WHERE t.cwd=${path} AND c.call_id=${call.callId}`,
        ),
      ).toHaveLength(1);
      const { threads } = await fixture.gw.api.listThreads({ projectId: fixture.project.id });
      expect(threads.find((thread) => thread.cwd === path)).toMatchObject({
        startedByThreadId: qualifyId(call.actorId, node),
        parentThreadId: "",
        spawnedByAgent: false,
      });
    } finally {
      resume.resolve();
      await first.catch(() => {});
      observed.mockRestore();
    }
  }, 20_000);

  test("unlink during checkout refuses the incoming call and removes its checkout", async () => {
    const peer = await rememberPeer();
    const call = linkedCall("start_thread");
    let path = "";

    const observed = observePreparation(async (created) => {
      path = created;
      await computers.store.remove(peer, true);
    });

    try {
      await expect(fixture.gw.core.linkedAgents.receive(peer, call)).rejects.toThrow("no longer linked");
      expect(path).toBeTruthy();
      expect(existsSync(path)).toBe(false);
      expect(await fixture.sql((sql) => sql`SELECT id FROM turns WHERE linked_call_id=${call.callId}`)).toHaveLength(0);
    } finally {
      observed.mockRestore();
    }
  }, 20_000);

  test("linked spawn rolls back on receipt failure and retries in a fresh checkout", async () => {
    const call = linkedCall("spawn");
    const receive = () => fixture.gw.core.linkedAgents.receive(node, call);
    const paths: string[] = [];

    const observed = observePreparation(async (path) => {
      paths.push(path);
    });

    try {
      await fixture.sql(
        (sql) =>
          sql`CREATE TRIGGER reject_test_receipt BEFORE INSERT ON computer_agent_calls BEGIN SELECT RAISE(ABORT, 'receipt unavailable'); END`,
      );
      await expect(receive()).rejects.toMatchObject({ reason: { cause: { message: "receipt unavailable" } } });
      expect(paths).toHaveLength(1);
      expect(existsSync(paths[0]!)).toBe(false);
      expect(await fixture.sql((sql) => sql`SELECT id FROM threads WHERE title='Remote spawn task'`)).toHaveLength(0);
      await fixture.sql((sql) => sql`DROP TRIGGER reject_test_receipt`);
      const result = await receive();
      expect(await receive()).toEqual(result);
      expect(paths).toHaveLength(2);
      expect(paths[0]).not.toBe(paths[1]);
      expect(existsSync(paths[1]!)).toBe(true);
    } finally {
      await fixture.sql((sql) => sql`DROP TRIGGER IF EXISTS reject_test_receipt`);
      observed.mockRestore();
    }
  }, 20_000);
});
