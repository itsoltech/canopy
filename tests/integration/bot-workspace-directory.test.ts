import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { expect, test } from "bun:test";
import { claimedBotAction, heldBotReply } from "./support/bot-action.ts";

test("workspace validation releases SQLite and a revoked bot lease cannot publish the new root", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
    const project = (await gw.api.createProject({ name: "Bot directories" })).project!;

    const workspace = (
      await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath: "/original" })
    ).workspace!;

    const action = await claimedBotAction(gw, "update_workspace", {
      workspace_id: workspace.id,
      root_path: "/replacement",
    });

    const held = heldBotReply();
    let probes = 0;
    gw.worker.handlers.set("listDirectory", (_cmd, reply) => {
      probes++;
      void held.wait().then(() => reply(true, { directoryPath: "/replacement" }));
    });
    expect(await held.during(action.invoke(), action.expire)).toHaveProperty("error", "bot lease lost");
    expect((await action.receipt()).status).toBe("pending");
    expect(
      (await gw.api.getOverview({})).projects.find((item) => item.id === project.id)?.workspaces[0]?.rootPath,
    ).toBe("/original");

    const turn = (await gw.core.bots.run((s) => s.claim(gw.userId)))!;
    expect(turn.id).toBe(action.turn.id);
    const invoke = () => action.invoke(turn);
    const saved = await invoke();
    expect(saved).toHaveProperty("rootPath", "/replacement");
    expect(await invoke()).toEqual(saved);
    expect(probes).toBe(2);
  } finally {
    await gw.close();
  }
}, 20_000);
