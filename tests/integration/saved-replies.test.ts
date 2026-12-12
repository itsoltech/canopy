import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { ItemStatus, Provider } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { Code } from "@connectrpc/connect";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { mountMobileNetwork } from "../../apps/gateway/src/network/devices.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { routedMobileClient } from "../../apps/mobile/src/api/routes.ts";
import { nodePinnedTransport } from "./support/phone.ts";
import { startScriptedSqliteTestGateway, openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { snapshot } from "./support/thread-move.ts";

const directory = tempDir("canopy-review-later-");

async function finish(gw: ScriptedTestGateway, threadId: string, text: string) {
  const running = await eventually(
    () => snapshot(gw, threadId),
    (s) => s.turns.at(-1)?.status === "running",
  );

  const turn = running.turns.at(-1)!;
  expect(turn.status).toBe("running");
  gw.worker.emit(threadId, turn.id, {
    case: "itemCompleted",
    value: {
      item: {
        itemId: turn.id,
        status: ItemStatus.COMPLETED,
        content: {
          case: "agentMessage",
          value: { text: "Working", phase: "commentary" },
        },
      },
    },
  });
  gw.worker.finish(threadId, turn.id, text);

  const completed = await eventually(
    () => snapshot(gw, threadId),
    (s) => s.turns.at(-1)?.status === "completed",
  );

  expect(completed.turns.at(-1)?.status).toBe("completed");

  return { threadId, turnId: turn.id, itemId: `msg-${turn.id}`, saved: true };
}

async function startThread(gw: ScriptedTestGateway) {
  gw.worker.holdTurns = true;
  const projectId = (await gw.api.createProject({ name: "Review later" })).project!.id;

  const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/review" }))
    .workspace!.id;

  const threadId = (
    await gw.api.createThread({ projectId, workspaceId, provider: Provider.CODEX, initialMessage: "Check" })
  ).thread!.id;

  return threadId;
}

test("saving a reply survives reading, later turns, archival and restart, until that save is reviewed", async () => {
  const file = join(directory, "gateway.sqlite");
  const key = randomBytes(32);
  let gw = await openScriptedSqliteTestGateway(file, key, {});
  const list = async () => (await gw.api.listSavedReplies({})).replies;

  try {
    const threadId = await startThread(gw);
    const first = await finish(gw, threadId, "First answer");

    expect(await failure(gw.api.setSavedReply({ ...first, itemId: first.turnId }))).toContain("Reply unavailable");
    expect(await failure(gw.api.setSavedReply({ ...first, turnId: crypto.randomUUID() }))).toContain(
      "Reply unavailable",
    );
    const controller = new AbortController();
    const seen = Promise.withResolvers<void>();

    const watch = (async () => {
      for await (const { change } of gw.api.watchOverview(
        { watchSavedReplies: true },
        { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]) },
      )) {
        if (change.case === "feeds") seen.resolve();

        if (change.case === "savedRepliesChanged") return change.value;
      }

      return false;
    })();

    try {
      await Promise.race([seen.promise, watch]);
      await Promise.all([gw.api.setSavedReply(first), gw.api.setSavedReply(first)]);
      expect(await watch).toBe(true);
    } finally {
      controller.abort();
      await watch.catch(() => {});
    }

    const original = await list();
    expect(original).toHaveLength(1);
    expect(original[0]).toMatchObject({
      preview: "First answer",
      hasNewerReply: false,
      archived: false,
      canRequestChanges: true,
    });
    await gw.api.markThreadSeen({ threadId, upToSeq: (await snapshot(gw, threadId)).thread!.lastSeq });
    await gw.api.sendMessage({ threadId, text: "Again", clientRequestId: crypto.randomUUID() });
    const second = await finish(gw, threadId, "Second answer");
    await gw.api.setSavedReply(second);
    await gw.api.setThreadArchived({ threadId, archived: true });
    await gw.close();
    gw = await openScriptedSqliteTestGateway(file, key, {}, gw);
    const retained = await list();
    expect(retained[0]?.canRequestChanges).toBe(false);
    expect(retained.map((r) => [r.itemId, r.preview, r.hasNewerReply, r.archived])).toEqual([
      [second.itemId, "Second answer", false, true],
      [first.itemId, "First answer", true, true],
    ]);
    const review = { ...first, saved: false, id: original[0]!.id };
    await Promise.all([gw.api.setSavedReply(review), gw.api.setSavedReply(review)]);
    expect((await list()).map((r) => r.itemId)).toEqual([second.itemId]);
    await gw.api.setSavedReply(first);
    await gw.api.setSavedReply(review);
    expect((await list()).map((r) => r.itemId)).toEqual([first.itemId, second.itemId]);
    await gw.api.deleteThread({ threadId });
    expect(await list()).toHaveLength(0);
    expect(await failure(gw.api.setSavedReply(first))).toContain("Reply unavailable");
  } finally {
    await gw.close();
  }
}, 30_000);

test("a paired phone can review a local save and loses both read and write access on revocation", async () => {
  const gw = await startScriptedSqliteTestGateway();

  const network = new NetworkAccess({
    store: new ComputerStore(gw.runtime, gw.userId, gw.secretsKey),
    host: "127.0.0.1",
    port: 0,
  });

  gw.core.network = network;
  const unmount = mountMobileNetwork(gw.core, network);

  try {
    const threadId = await startThread(gw);
    const answer = await finish(gw, threadId, "Private result");
    await gw.api.setSavedReply(answer);
    await network.start();
    await gw.api.updateNetworkAccess({ action: "set_enabled", enabled: true });
    const connection = gw.core.mobile.networkRoutes();
    const transport = nodePinnedTransport();
    const invitation = await gw.api.createMobilePairing({});

    const device = await routedMobileClient({ connection, transport }).pairing.exchangeMobilePairing({
      code: invitation.code,
      name: "Review phone",
      platform: "android",
    });

    const phone = routedMobileClient({ connection, transport, token: device.deviceToken });
    const [save] = (await phone.api.listSavedReplies({})).replies;
    expect(save).toMatchObject({ threadId, itemId: answer.itemId, preview: "Private result" });
    await phone.api.setSavedReply({ ...answer, id: save!.id, saved: false });
    expect((await gw.api.listSavedReplies({})).replies).toHaveLength(0);
    await phone.api.setSavedReply(answer);
    await gw.api.revokeMobileDevice({ id: device.device!.id });
    await expect(phone.api.listSavedReplies({})).rejects.toMatchObject({ code: Code.Unauthenticated });
    await expect(phone.api.setSavedReply(answer)).rejects.toMatchObject({ code: Code.Unauthenticated });
    expect((await gw.api.listSavedReplies({})).replies[0]?.itemId).toBe(answer.itemId);
  } finally {
    unmount();
    await network.close();
    await gw.close();
  }
}, 30_000);
