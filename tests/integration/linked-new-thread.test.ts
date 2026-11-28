import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fromBinary, isMessage } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  CreateThreadSchema,
  PermissionMode,
  PrepareThreadProviderSchema,
  Provider,
  ProviderProfileKind,
  ui,
} from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { THREAD_PROVIDER_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import { nodeRef, splitId } from "@canopy/domain/computers";
import { configAllowed } from "../../apps/gateway/src/computers/runtime-config.ts";
import { configComputer, createInstance, instanceOf, pairConfig, type ConfigComputer } from "./support/config-sync.ts";
import { eventually, failure, watchUntil } from "./support/gateway.ts";

const wait = async (predicate: () => Promise<boolean> | boolean) =>
  expect(await eventually(async () => predicate(), Boolean, 20_000)).toBe(true);

async function accounts(computer: ConfigComputer, source: string, reviewer: string) {
  for (const [harness, id, label] of [
    [Provider.CODEX, source, "Author"],
    [Provider.CLAUDE, "review", reviewer],
  ] as const)
    await createInstance(computer, {
      harness,
      id,
      label,
      kind: ProviderProfileKind.CLIPROXYAPI,
      baseUrl: "http://127.0.0.1:8400",
      apiKey: `fixture-${label}-account`,
    });
}

async function switchWorker(home: ConfigComputer, targetSession: string) {
  const { gateway } = home;
  gateway.worker.link.close();

  const worker = await gateway.connect(gateway.workerId, gateway.workerCredential, "linux", {
    claude: true,
    resumeJournal: true,
    hello: { capabilities: [THREAD_PROVIDER_SWITCH_CAPABILITY] },
  });

  const sessions = new Map<string, string>();
  worker.handlers.set("createThread", (value, reply) => {
    if (!isMessage(value, CreateThreadSchema)) throw new Error("Missing CreateThread");
    const spec = (value.profiledThread?.thread ?? value.thread)!;
    const session = crypto.randomUUID();
    sessions.set(spec.threadId, session);
    reply(true);
    worker.emit(spec.threadId, "", { case: "threadReady", value: { providerThreadId: session } });
  });
  worker.handlers.set("prepareThreadProvider", (value, reply) => {
    if (!isMessage(value, PrepareThreadProviderSchema)) throw new Error("Missing PrepareThreadProvider");
    reply(true, {
      preparedThreadProvider: {
        providerThreadId: value.reusableProviderThreadId || targetSession,
        resumed: Boolean(value.reusableProviderThreadId),
      },
    });
  });

  return { worker, sessions };
}

async function loseSwitchReply(home: ConfigComputer, send: () => Promise<ui.SendMessageResponse>) {
  const serve = home.links.options.serve!;
  home.links.options.serve = async function* (method, ...args) {
    for await (const response of serve(method, ...args)) {
      if (method.name === "SwitchThreadProvider")
        throw new ConnectError("Reply lost after admission", Code.DeadlineExceeded);
      yield response;
    }
  };

  try {
    expect(await failure(send())).toContain("not confirmed");
  } finally {
    home.links.options.serve = serve;
  }
}

async function expectMirroredChanges(viewer: ConfigComputer, threadId: string, reviewerOnA: string) {
  const mirrored = await eventually(
    async () =>
      (
        await watchUntil(viewer.gateway.api, threadId, (entries) =>
          entries.some((entry) => entry.change.case === "snapshot"),
        )
      ).find((entry) => entry.change.case === "snapshot"),
    (entry) =>
      entry?.change.case === "snapshot" &&
      entry.change.value.items.filter(({ item }) => item?.content.case === "modelChange").length >= 2,
  );

  if (!mirrored) throw new Error("Missing thread snapshot");

  expect(mirrored.syncing).toBe(true);

  if (mirrored.change.case !== "snapshot") throw new Error("Missing mirror snapshot");

  const changes = mirrored.change.value.items.flatMap(({ item }) =>
    item?.content.case === "modelChange" ? [[item.content.value.previousProfileId, item.content.value.profileId]] : [],
  );

  expect(changes).toEqual([
    ["daily", reviewerOnA],
    [reviewerOnA, "daily"],
  ]);
}

describe.skipIf(!dockerAvailable)("new thread on a shared project that lives only on a linked computer", () => {
  let a: ConfigComputer;
  let b: ConfigComputer;
  let projectB: ui.Project;
  let workspaceB: ui.Workspace;
  beforeAll(async () => {
    a = await configComputer("Laptop A");
    b = await configComputer("Studio B");
    projectB = (await b.gateway.api.createProject({ name: "wrk-ai" })).project!;

    workspaceB = (
      await b.gateway.api.createWorkspace({
        projectId: projectB.id,
        workerId: b.gateway.workerId,
        rootPath: "/repo/wrk-ai",
        label: "wrk-ai",
      })
    ).workspace!;

    await accounts(a, "daily", "Editor on A");
    await accounts(b, "office", "Editor on B");
    await pairConfig(a, b);
    await wait(() => configAllowed(a.links, b.node) && configAllowed(b.links, a.node));
  }, 90_000);
  afterAll(async () => {
    await a?.close();
    await b?.close();
  }, 30_000);

  const remoteId = () => `${workspaceB.id}~${nodeRef(b.node)}`;

  const sharedOnA = async () =>
    (await a.gateway.api.getOverview({})).projects.find(
      (p) => p.kind !== "scratch" && !p.nodeId && p.workspaces.some((w) => w.id === remoteId()),
    );

  test("A's overview stream keeps B's workspace on the shared project after A republishes it", async () => {
    await wait(async () => Boolean(await sharedOnA()));
    const project = (await sharedOnA())!;
    const remote = project.workspaces.find((w) => w.id === remoteId())!;
    // The picker lists the workers the project's workspaces name: B's worker is in A's overview and online.
    expect((await a.gateway.api.getOverview({})).workers.find((w) => w.id === remote.workerId)?.online).toBe(true);

    const controller = new AbortController();
    const updates: ui.Project[] = [];

    const watching = (async () => {
      try {
        for await (const update of a.gateway.api.watchOverview({}, { signal: controller.signal }))
          if (update.change.case === "project" && update.change.value.id === project.id)
            updates.push(update.change.value);
      } catch {
        /* aborted */
      }
    })();

    try {
      await Bun.sleep(300);
      // Renaming on A republishes A's own row of the shared project to every overview stream.
      await a.gateway.api.renameProject({ projectId: project.id, name: "wrk-ai renamed" });
      await wait(() => updates.some((p) => p.name === "wrk-ai renamed"));
      await Bun.sleep(500);
      const last = updates.at(-1)!;
      expect(last.workspaces.map((w) => w.id)).toContain(remoteId());
      expect(updates.filter((p) => !p.workspaces.some((w) => w.id === remoteId()))).toEqual([]);
    } finally {
      controller.abort();
      await watching;
    }
  }, 30_000);

  test("creating a thread from A on B's worker lives on B", async () => {
    const project = (await sharedOnA())!;

    const created = (
      await a.gateway.api.createThread({
        projectId: project.id,
        workspaceId: remoteId(),
        title: "Remote new thread",
        provider: Provider.CODEX,
        permissionMode: PermissionMode.ASK,
        clientRequestId: crypto.randomUUID(),
      })
    ).thread!;

    expect(created.nodeId).toBe(b.node);
    const local = (await b.gateway.api.getThread({ threadId: created.id.split("~")[0]! })).thread;
    expect(local?.projectId).toBe(projectB.id);
  }, 30_000);

  test("a queued provider change from A runs once on B using B's instance ids and opaque native binding", async () => {
    const reviewerOnA = `review-${b.node.slice(0, 8)}`;
    const targetSession = crypto.randomUUID();
    const { worker, sessions } = await switchWorker(b, targetSession);
    await wait(async () =>
      Boolean(
        (await instanceOf(b, Provider.CLAUDE, "review"))?.workers.find((w) => w.workerId === b.gateway.workerId)
          ?.available,
      ),
    );

    await wait(async () => (await instanceOf(a, Provider.CLAUDE, reviewerOnA))?.label === "Editor on B");
    await wait(async () => Boolean(await sharedOnA()));

    const created = (
      await a.gateway.api.createThread({
        projectId: (await sharedOnA())!.id,
        workspaceId: remoteId(),
        provider: Provider.CODEX,
        providerProfileId: "daily",
        permissionMode: PermissionMode.ASK,
        clientRequestId: crypto.randomUUID(),
      })
    ).thread!;

    const threadId = created.id;
    const localId = splitId(threadId).id;
    const remote = async () => (await a.gateway.api.getThread({ threadId })).thread!;
    const local = async () => (await b.gateway.api.getThread({ threadId: localId })).thread!;
    await wait(() => sessions.has(localId));
    const sourceSession = sessions.get(localId)!;
    await wait(async () => (await local()).providerThreadId === sourceSession);
    await wait(async () => (await remote()).providerThreadId === sourceSession);
    const source = await remote();
    expect(source).toMatchObject({
      canSwitchProvider: true,
      providerProfileId: "daily",
      providerThreadId: sourceSession,
      providerBindingId: "",
    });
    expect((await local()).providerProfileId).toBe("office");

    worker.holdTurns = true;

    const send = async (text: string) =>
      (
        await a.gateway.api.sendMessage({
          threadId,
          text,
          clientRequestId: crypto.randomUUID(),
          delivery: ui.MessageDelivery.QUEUE,
        })
      ).turn!;

    const first = await send("Draft the report.");
    await wait(() => worker.started.has(splitId(first.id).id));

    const request = {
      message: {
        threadId,
        text: "Review the report.",
        clientRequestId: crypto.randomUUID(),
        draftId: crypto.randomUUID(),
      },
      provider: Provider.CLAUDE,
      providerProfileId: reviewerOnA,
      expectedProvider: source.provider,
      expectedProviderProfileId: source.providerProfileId,
      expectedProviderThreadId: source.providerThreadId,
      expectedProviderBindingId: source.providerBindingId,
    };

    await loseSwitchReply(b, () => a.gateway.api.switchThreadProvider(request));
    const switched = (await a.gateway.api.switchThreadProvider(request)).turn!;
    expect((await a.gateway.api.switchThreadProvider(request)).turn?.id).toBe(switched.id);
    await wait(async () => Boolean((await remote()).pendingProviderSelection));
    expect(await remote()).toMatchObject({
      providerProfileId: "daily",
      pendingProviderSelection: { providerProfileId: reviewerOnA },
    });
    expect(await local()).toMatchObject({
      providerProfileId: "office",
      pendingProviderSelection: { providerProfileId: "review" },
    });
    const followup = await send("Publish the review.");
    worker.holdTurns = false;
    worker.finish(localId, splitId(first.id).id);
    await wait(() => worker.started.has(splitId(followup.id).id));

    const binding = splitId(switched.id).id;
    await wait(async () => (await remote()).providerThreadId === targetSession);
    const destination = await remote();
    expect(destination).toMatchObject({
      provider: Provider.CLAUDE,
      providerProfileId: reviewerOnA,
      providerThreadId: targetSession,
      providerBindingId: binding,
    });
    expect(await local()).toMatchObject({
      providerProfileId: "review",
      providerThreadId: targetSession,
      providerBindingId: binding,
    });
    expect(
      (
        await a.gateway.api.getComposerDraftDelivery({
          id: request.message.draftId,
          threadId,
          clientRequestId: request.message.clientRequestId,
        })
      ).confirmed,
    ).toBe(true);
    expect((await a.gateway.api.switchThreadProvider(request)).turn?.id).toBe(switched.id);

    const back = {
      message: { threadId, text: "Revise the report.", clientRequestId: crypto.randomUUID() },
      provider: Provider.CODEX,
      providerProfileId: "daily",
      expectedProvider: destination.provider,
      expectedProviderProfileId: destination.providerProfileId,
      expectedProviderThreadId: destination.providerThreadId,
      expectedProviderBindingId: destination.providerBindingId,
    };

    const returned = (await a.gateway.api.switchThreadProvider(back)).turn!;
    await wait(() => worker.started.has(splitId(returned.id).id));
    await wait(async () => (await remote()).providerThreadId === sourceSession);
    expect(await remote()).toMatchObject({
      providerProfileId: "daily",
      providerThreadId: sourceSession,
      providerBindingId: splitId(returned.id).id,
    });

    const stale = {
      ...request,
      message: { threadId, text: "Switch from the original binding.", clientRequestId: crypto.randomUUID() },
    };

    expect(await failure(a.gateway.api.switchThreadProvider(stale))).toContain("agent changed");
    await expectMirroredChanges(a, threadId, reviewerOnA);
    expect((await a.gateway.api.getOverview({})).mirrorInstanceIds).toEqual({});

    const starts = worker.commands.flatMap(({ case: command, value }) => {
      if (command !== "startTurn") return [];
      const spec = (value.profiledThread?.thread ?? value.thread)!;

      return [[value.turnId, spec.providerProfileId, spec.providerThreadId, spec.providerBindingId]];
    });

    expect(starts).toEqual([
      [splitId(first.id).id, "office", sourceSession, ""],
      [binding, "review", targetSession, binding],
      [splitId(followup.id).id, "review", targetSession, binding],
      [splitId(returned.id).id, "office", sourceSession, splitId(returned.id).id],
    ]);
  }, 45_000);

  test("the mirror refreshes the home's profile aliases when either peer changes configuration sharing", async () => {
    const aliases = async () => {
      const bytes = (await a.links.mirror.state(b.node))?.overview;

      return bytes && fromBinary(ui.GetOverviewResponseSchema, bytes).mirrorInstanceIds;
    };

    const reviewer = `review-${b.node.slice(0, 8)}`;
    await wait(async () => (await aliases())?.["claude:review"] === reviewer);

    for (const [computer, peer] of [
      [a, b],
      [b, a],
    ] as const) {
      await computer.sharing(peer.node, false);

      try {
        await wait(async () => {
          const mapping = await aliases();

          return Boolean(mapping && Object.keys(mapping).length === 0);
        });
      } finally {
        await computer.sharing(peer.node, true);
      }

      await wait(async () => (await aliases())?.["claude:review"] === reviewer);
    }
  }, 65_000);
});
