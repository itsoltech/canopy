import { create } from "@bufbuild/protobuf";
import { expect, test } from "bun:test";
import { Code, ConnectError } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { mountMobileNetwork } from "../../apps/gateway/src/network/devices.ts";
import { NetworkAccess } from "../../apps/gateway/src/network/network.ts";
import { routedMobileClient } from "../../apps/mobile/src/api/routes.ts";
import { postRoomMessage } from "../../apps/mobile/src/features/bot-rooms/post-room-message.ts";
import { pairedQueries, readRoomList, roomListKey } from "../../apps/mobile/src/features/bot-rooms/read-room-list.ts";
import { RoomHistoryStore } from "../../apps/mobile/src/features/bot-rooms/room-history.ts";
import { member } from "./fixtures/bot-room-finish.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { nodePinnedTransport } from "./support/phone.ts";

function phoneLists(client: ReturnType<typeof routedMobileClient>, projectId: string) {
  const expired: (typeof client)[] = [];
  const queries = pairedQueries(client, (source) => expired.push(source), "Offline");
  const key = (scope?: string) => roomListKey(scope, [projectId]);

  return {
    expired,
    capabilities: () =>
      queries.read("GetClientCapabilities", (signal) => client.api.getClientCapabilities({}, { signal }), -1),
    roomAccess: () =>
      queries.snapshot<ui.ClientCapabilities>("GetClientCapabilities").data?.methods.includes("ListBotRooms"),
    read: (scope?: string) =>
      queries.read(
        key(scope),
        (signal) => readRoomList(client, queries, (source) => expired.push(source), scope, [projectId], signal),
        -1,
      ),
    preview: (scope?: string) => queries.snapshot<ui.BotRoom[]>(key(scope)).data?.[0]?.lastMessage?.text,
  };
}

test("a paired phone can publish a room material and loses its preview after revocation", async () => {
  const gw = await startScriptedSqliteTestGateway();

  const network = new NetworkAccess({
    store: new ComputerStore(gw.runtime, gw.userId, gw.secretsKey),
    host: "127.0.0.1",
  });

  gw.core.network = network;
  const unmount = mountMobileNetwork(gw.core, network);
  let history: RoomHistoryStore | undefined;

  try {
    await network.start();
    await gw.api.updateNetworkAccess({ action: "set_enabled", enabled: true });
    const connection = gw.core.mobile.networkRoutes();
    const pinned = nodePinnedTransport();
    const paths = new Set<string>();
    let historyOffline = false;
    let listsOffline = false;
    let capsError: ConnectError | undefined;

    const transport = {
      ...pinned,
      fetch: (...args: Parameters<typeof pinned.fetch>) => {
        const path = new URL(args[0]).pathname;
        paths.add(path);

        if (capsError && path.endsWith("/GetClientCapabilities")) throw capsError;

        if (listsOffline && path.endsWith("/ListBotRooms")) throw new ConnectError("Offline", Code.Unavailable);

        if (historyOffline && path.endsWith("/GetBotRoom")) throw new TypeError("Network unavailable");

        return pinned.fetch(...args);
      },
    };

    const pairing = await gw.api.createMobilePairing({});

    const device = await routedMobileClient({ connection, transport }).pairing.exchangeMobilePairing({
      code: pairing.code,
      name: "Room phone",
      platform: "android",
    });

    const client = routedMobileClient({ connection, transport, token: device.deviceToken });
    const phone = client.domains.bots;
    const projectId = (await gw.api.createProject({ name: "Room files" })).project!.id;
    const botId = await member(gw, "Reader", true);

    const { room } = await phone.createBotRoom({
      projectId,
      name: "Review",
      memberBotIds: [botId],
      clientRequestId: crypto.randomUUID(),
    });

    const target = { roomId: room!.id, expectedEpoch: room!.epoch };

    const file = (await gw.api.uploadAttachment({ name: "handoff.txt", data: new TextEncoder().encode("File body") }))
      .attachment!;

    const selection = { attachmentId: file.id };
    const preview = await phone.previewBotRoomMaterial({ ...target, selection });

    const posted = await phone.postBotRoomMessage({
      ...target,
      mode: "note",
      text: "Owner’s handoff note",
      clientRequestId: crypto.randomUUID(),
      materials: [{ ...selection, sourceRevision: preview.sourceRevision }],
    });

    let lost: Code | undefined;
    history = new RoomHistoryStore(
      {
        read: (beforeSequence, signal) => phone.getBotRoom({ roomId: target.roomId, beforeSequence }, { signal }),
        activity: (signal) => phone.getBotRoomActivity({ roomId: target.roomId }, { signal }),
      },
      () => {},
      (cause) => {
        lost = cause.code;
      },
    );
    history.apply(posted);
    const grant = history.state.view!.entries[0]!.materials[0]!;
    expect(grant.label).toBe("handoff.txt");
    expect(grant.previewJson).toContain("handoff.txt");
    expect(grant.revoked).toBe(false);

    // A revocation from another client must reach the next phone read, including the material label.
    await gw.api.controlBotRoom({
      ...target,
      action: "revoke_material",
      materialId: grant.id,
      clientRequestId: crypto.randomUUID(),
    });
    await history.refresh();
    expect(history.state.view!.entries[0]!.materials[0]).toMatchObject({
      id: grant.id,
      revoked: true,
      label: "Unavailable material",
    });
    expect(history.state.view!.entries[0]!.materials[0]!.previewJson).toBeUndefined();

    for (const method of ["CreateBotRoom", "PreviewBotRoomMaterial", "PostBotRoomMessage", "GetBotRoom"])
      expect(paths.has(`/${ui.BotService.typeName}/${method}`)).toBe(true);

    const next = await phone.controlBotRoom({ ...target, action: "reset", clientRequestId: crypto.randomUUID() });
    const cached = posted.entries[0]!;
    const refreshed = next.entries.find((entry) => entry.id === cached.id)!;
    const signal = new AbortController().signal;

    const retry = create(ui.PostBotRoomMessageRequestSchema, {
      roomId: target.roomId,
      expectedEpoch: next.room!.epoch,
      text: "My edited excerpt from handoff.txt",
      mode: "note",
      clientRequestId: crypto.randomUUID(),
    });

    expect(retry.expectedEpoch).toBe(cached.epoch + 1);
    // The failed draft can still hold the old preview. A retry resolves the entry through the paired phone again.
    await expect(postRoomMessage(phone, retry, cached, signal)).rejects.toMatchObject({
      code: Code.InvalidArgument,
      rawMessage: "This quote changed or is unavailable. Edit your message to review it.",
    });
    const afterRetry = await phone.getBotRoom({ roomId: target.roomId });
    expect(afterRetry.entries.some((entry) => entry.text === retry.text)).toBe(false);

    const edited = { ...retry, text: refreshed.text + "\n\nFor the new group", clientRequestId: crypto.randomUUID() };
    await postRoomMessage(phone, edited, refreshed, signal);
    const repeated = await postRoomMessage(phone, edited, refreshed, signal);
    expect(repeated.entries.filter((entry) => entry.text === edited.text)).toHaveLength(1);

    const lists = phoneLists(client, projectId);
    await lists.read();
    await lists.read(projectId);
    expect(lists.preview()).toBe(edited.text);
    expect(lists.preview(projectId)).toBe(edited.text);

    listsOffline = true;
    await expect(lists.read()).rejects.toMatchObject({ code: Code.Unavailable });
    expect(lists.preview()).toBe(edited.text);
    expect(lists.expired).toHaveLength(0);
    await lists.capabilities();
    expect(lists.roomAccess()).toBe(true);
    capsError = new ConnectError("Permission removed", Code.PermissionDenied);
    await expect(lists.capabilities()).rejects.toMatchObject({ code: Code.PermissionDenied });
    expect(lists.preview()).toBeUndefined();
    expect(lists.preview(projectId)).toBeUndefined();
    expect(lists.roomAccess()).toBe(false);
    capsError = new ConnectError("Offline", Code.Unavailable);
    await expect(lists.capabilities()).rejects.toMatchObject({ code: Code.Unavailable });
    expect(lists.roomAccess()).toBe(false);
    expect(lists.expired).toHaveLength(0);

    capsError = undefined;
    listsOffline = false;
    await lists.capabilities();
    await lists.read();
    await lists.read(projectId);
    expect(lists.preview()).toBe(edited.text);

    await gw.api.revokeMobileDevice({ id: device.device!.id });
    await expect(lists.read(projectId)).rejects.toMatchObject({ code: Code.Unauthenticated });
    expect(lists.expired).toHaveLength(1);
    expect(lists.expired[0]).toBe(client);
    expect(lists.preview(projectId)).toBeUndefined();
    expect(lists.preview()).toBeUndefined();
    expect(await lists.read()).toEqual([]);

    // The light activity read receives the actual denial. The full read cannot confirm it while disconnected.
    historyOffline = true;
    await history.refreshActivity();
    expect(paths.has(`/${ui.BotService.typeName}/GetBotRoomActivity`)).toBe(true);
    expect(lost).toBe(Code.Unauthenticated);
    expect(history.state.view).toBeUndefined();
  } finally {
    history?.dispose();
    unmount();
    await network.close();
    await gw.close();
  }
}, 30_000);
