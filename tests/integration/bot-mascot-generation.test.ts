import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { bots, Provider, ProviderProfileKind, ui, UsageScope } from "@canopy/contracts";
import { BOT_MASCOT_REFERENCE_IMAGE, GENERATE_TEXT_IMAGE } from "@canopy/domain/bot-mascot";
import { qualifyId } from "@canopy/domain/computers";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { Code, ConnectError } from "@connectrpc/connect";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { linkedComputers } from "./support/computers.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const body = "M 20 7 C 29 7 34 12 34 21 C 34 30 29 34 20 34 C 11 34 6 30 6 21 C 6 12 11 7 20 7 Z";
const text = JSON.stringify({ body, eyeY: 20 });
const shape = `custom:v1:20:${body}`;
const description = "A round owl with tiny ears";

const referenceImage = new Uint8Array(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=", "base64"),
);

const capability = { hello: { capabilities: ["generate_text", "cancel_text_generation_v1"] } };
const imageCapability = { hello: { capabilities: [...capability.hello.capabilities, GENERATE_TEXT_IMAGE] } };

test("mascot previews use the exact draft and saved selection, account usage, and save only through bot settings", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: imageCapability });

  try {
    const profileId = "mascot-fixture";
    await gw.api.saveProviderInstance({
      harness: Provider.CODEX,
      id: profileId,
      label: "Mascot fixture",
      create: true,
      kind: ProviderProfileKind.CLIPROXYAPI,
      baseUrl: "http://127.0.0.1:1",
      apiKey: "fixture",
      allWorkers: true,
    });

    const ready = await eventually(
      async () =>
        (await gw.api.getOverview({})).workers.some(
          (w) =>
            w.id === gw.workerId &&
            w.appliedVersion === w.configVersion &&
            w.providerInstances.some((p) => p.id === profileId && p.enabled && p.available),
        ),
      Boolean,
    );

    expect(ready).toBe(true);

    await gw.api.updateUserSettings({
      expectedVersion: (await gw.api.getSettings({})).user!.version,
      textGeneration: { provider: Provider.CODEX, profileId: "native", model: "gpt-6.1-sol", effort: "low" },
    });
    gw.worker.handlers.set("generateText", (_, reply) =>
      reply(true, {
        generatedText: text,
        consumedUsages: [{ scope: UsageScope.TURN, model: "gpt-5.5", inputTokens: 7n }],
      }),
    );

    const selection = {
      provider: Provider.CODEX,
      providerInstance: profileId,
      model: "gpt-5.5",
      effort: "high",
    };

    const pinned = { ...selection, workerId: gw.workerId };
    const draft = { ...selection, prompt: description };
    const { shape: preview } = await gw.api.generateBotMascot({ ...selection, referenceImage });
    expect(preview).toBe(shape);

    const configuration = { ...pinned, name: "Mascot fixture", shape: "round", color: "#224488" };
    const { bot } = await gw.api.createBot({ configuration, clientRequestId: crypto.randomUUID() });
    const botId = bot!.id;
    expect((await gw.api.generateBotMascot({ botId, prompt: description })).shape).toBe(shape);
    expect((await gw.api.getBot({ botId })).bot?.configuration?.shape).toBe("round");
    const requests = gw.worker.commands.flatMap((cmd) => (cmd.case === "generateText" ? [cmd.value] : []));
    expect(requests).toHaveLength(2);

    for (const request of requests) {
      expect(request).toMatchObject({ provider: Provider.CODEX, profileId, model: "gpt-5.5", effort: "high" });
    }

    expect(requests[0]?.referenceImage).toEqual(referenceImage);
    expect(requests[0]?.prompt).toContain("Use the attached image as a visual reference.");
    expect(requests[1]?.referenceImage).toBeUndefined();
    expect(requests[1]?.prompt).toContain(description);

    const usage = await gw.api.getUsageStats({ days: 1 });
    expect(usage.totals).toMatchObject({ inputTokens: 14n, reports: 2n });

    const updated = await gw.api.updateBot({ botId, configuration: { ...configuration, shape: preview } });
    expect(updated.bot?.configuration?.shape).toBe(shape);

    const created = await gw.api.createBot({
      configuration: { ...configuration, name: "Custom mascot", shape: preview },
      clientRequestId: crypto.randomUUID(),
    });

    expect(created.bot?.configuration?.shape).toBe(shape);

    expect(await failure(gw.api.generateBotMascot({ ...draft, workerId: crypto.randomUUID() }))).toContain(
      "[unavailable] Connect a worker with this provider instance",
    );
    expect(await failure(gw.api.generateBotMascot({ botId, ...draft }))).toContain(
      "[invalid_argument] Use the saved bot or a draft model selection.",
    );
    expect(
      await failure(gw.api.generateBotMascot({ ...draft, referenceImage: new TextEncoder().encode("<svg />") })),
    ).toContain("[invalid_argument] Choose a PNG, JPEG, or WebP image.");
    expect(gw.worker.commands.filter((cmd) => cmd.case === "generateText")).toHaveLength(2);
  } finally {
    await gw.close();
  }
}, 15_000);

function computer(gw: ScriptedTestGateway) {
  const links = linkedComputers({
    core: gw.core,
    store: new ComputerStore(gw.runtime, gw.userId, gw.secretsKey),
    host: "127.0.0.1",
    heartbeatMs: 100,
    serve: remoteServe(uiHandlers(gw.core), gw.core),
  });

  gw.core.computers = links;
  gw.core.network = links.options.network;

  return links;
}

test("linked mascot previews honor the bot and selected worker home and reject unplaced linked drafts", async () => {
  const here = await startScriptedSqliteTestGateway({ role: "desktop", worker: capability });
  const there = await startScriptedSqliteTestGateway({ role: "desktop", worker: imageCapability });
  const localLink = computer(here);
  const homeLink = computer(there);

  try {
    await localLink.start();
    await homeLink.start();
    const home = homeLink.hello().nodeId;
    const pairing = await localLink.createPairing(false);
    await homeLink.pair(localLink.addresses[0]!, pairing.code, false);
    expect(await eventually(async () => localLink.reachable().includes(home), Boolean, 10_000)).toBe(true);

    there.worker.handlers.set("generateText", (_, reply) => reply(true, { generatedText: text }));
    const selection = { provider: Provider.CODEX, providerInstance: "native", model: "gpt-5.5" };
    const workerId = there.workerId;

    const { bot } = await there.api.createBot({
      clientRequestId: crypto.randomUUID(),
      configuration: { ...selection, workerId, name: "Linked mascot", shape: "round", color: "#224488" },
    });

    const savedRequest = { botId: qualifyId(bot!.id, home), prompt: description };
    const saved = await here.api.generateBotMascot({ ...savedRequest, referenceImage });
    expect(saved.shape).toBe(shape);
    expect(there.worker.commands.find((cmd) => cmd.case === "generateText")?.value.referenceImage).toEqual(
      referenceImage,
    );

    const negotiated = localLink.capabilities.bind(localLink);
    localLink.capabilities = (id) => negotiated(id).filter((name) => name !== BOT_MASCOT_REFERENCE_IMAGE);
    expect(await failure(here.api.generateBotMascot({ ...savedRequest, referenceImage }))).toContain(
      "needs an update for this action",
    );

    const draft = await here.api.generateBotMascot({
      ...selection,
      workerId: qualifyId(workerId, home),
      prompt: description,
    });

    expect(draft.shape).toBe(shape);
    expect(here.worker.commands.filter((cmd) => cmd.case === "generateText")).toHaveLength(0);

    const request = create(bots.GenerateBotMascotRequestSchema, { ...selection, prompt: description });

    const unplaced = Array.fromAsync(
      localLink.remote(home, ui.GatewayService.method.generateBotMascot, request, AbortSignal.timeout(3_000)),
    );

    expect(await failure(unplaced)).toContain("[permission_denied] Choose a worker on this computer.");
    expect(there.worker.commands.filter((cmd) => cmd.case === "generateText")).toHaveLength(2);
  } finally {
    await homeLink.close();
    await localLink.close();
    await there.close();
    await here.close();
  }
}, 25_000);

test("non-path output and outlines crossing the face are rejected, and cancellation reaches the worker", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker: capability });

  const request = {
    provider: Provider.CODEX,
    providerInstance: "native",
    model: "gpt-5.5",
    prompt: description,
  };

  try {
    expect(await failure(gw.api.generateBotMascot({ ...request, referenceImage }))).toContain(
      "[failed_precondition] Update the worker to generate a shape from an image.",
    );
    expect(gw.worker.commands.filter((cmd) => cmd.case === "generateText")).toHaveLength(0);

    gw.worker.handlers.set("generateText", (_, reply) =>
      reply(true, { generatedText: JSON.stringify({ body: '<path onload="throw 1"/>', eyeY: 20 }) }),
    );
    expect(await failure(gw.api.generateBotMascot(request))).toContain(
      "[unavailable] The model returned an invalid mascot.",
    );
    const notched = "custom:v1:20:M 2 2 L 38 2 L 38 17 L 10 17 L 10 19 L 38 19 L 38 38 L 2 38 Z";
    expect(
      await failure(
        gw.api.createBot({
          configuration: { ...request, name: "Invalid mascot", color: "#f97316", shape: notched },
          clientRequestId: crypto.randomUUID(),
        }),
      ),
    ).toContain("[invalid_argument] a name, known mascot shape");

    const dispatched = Promise.withResolvers<string>();
    gw.worker.handlers.set("generateText", (_, _reply, id) => dispatched.resolve(id!));
    const abort = new AbortController();
    const pending = failure(gw.api.generateBotMascot(request, { signal: abort.signal }));

    const commandId = await Promise.race([
      dispatched.promise,
      pending.then((reason) => Promise.reject(new Error(reason))),
    ]);

    abort.abort(new ConnectError("Cancelled", Code.Canceled));
    expect(await pending).toContain("[canceled]");

    const reached = await eventually(
      async () =>
        gw.worker.commands.some((cmd) => cmd.case === "cancelTextGeneration" && cmd.value.commandId === commandId),
      Boolean,
    );

    expect(reached).toBe(true);
  } finally {
    await gw.close();
  }
}, 15_000);
