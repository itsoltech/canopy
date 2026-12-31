import { Provider, ProviderProfileKind } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import type { JsonObject } from "@canopy/domain";
import { startInstanceFixture, startSqliteBotFixture, type InstanceFixture } from "./instance-fixture.ts";
import { eventually, type ScriptedTestGateway, type TestGateway } from "./gateway.ts";

export const botTestDatabases: ("postgres" | "sqlite")[] =
  process.env["CANOPY_TEST_DUAL_DB"] === "1" && dockerAvailable ? ["postgres", "sqlite"] : ["sqlite"];

/** Real WorkerHost and gRPC; only the provider CLIs are scripted. */
export function harnessBots(
  gatewayOptions: Parameters<typeof startInstanceFixture>[1] = {},
  workerOptions: Parameters<typeof startInstanceFixture>[2] = {},
) {
  return startInstanceFixture(true, gatewayOptions, workerOptions).then(withBotCalls<TestGateway>);
}

export function harnessBotsFor(database: "postgres" | "sqlite", options: Parameters<typeof harnessBots>[0] = {}) {
  return database === "sqlite"
    ? startSqliteBotFixture(options).then(withBotCalls<ScriptedTestGateway>)
    : harnessBots(options);
}

async function withBotCalls<Gateway extends ScriptedTestGateway>(f: InstanceFixture<Gateway>) {
  for (const provider of [Provider.CLAUDE, Provider.CODEX, Provider.GROK]) {
    await f.save(provider, "bot-native");
    await f.gw.api.setInstanceModels({
      harness: provider,
      id: "native",
      models: { custom: ["fixture-model", "other-model"] },
    });
  }

  f.gw.core.bots.start();
  const read = (id: string) => f.gw.core.bots.run((s) => s.conversation(f.gw.userId, id));

  const add = async (provider: Provider, workerId = f.workerId, policy = "safe") =>
    (
      await f.gw.api.createBot({
        clientRequestId: crypto.randomUUID(),
        configuration: {
          name: `Harness ${crypto.randomUUID().slice(0, 8)}`,
          shape: "round",
          color: "#22aaff",
          provider,
          providerInstance: "native",
          model: "fixture-model",
          approvalPolicy: policy,
          workerId,
        },
      })
    ).bot!;

  const send = (id: string, text: string) =>
    f.gw.api.sendBotMessage({ botId: id, text, clientRequestId: crypto.randomUUID() });

  const settled = (id: string) =>
    eventually(
      () => read(id),
      (r) => !r.working,
      10_000,
    );

  // Forwarding queues a separate report. The bot can be idle before that report arrives.
  const waitForThreadReport = async (id: string, threadId: string) => {
    const reported = await eventually(
      async () => {
        const chat = await read(id);

        return !chat.working && chat.messages.some((m) => m.senderId === threadId);
      },
      Boolean,
      10_000,
    );

    if (!reported) throw new Error("Bot did not finish handling the forwarded thread's report");
  };

  const tool = (id: string, name: string, args: JsonObject = {}) =>
    send(id, `TOOL:${name}\nARGS:${JSON.stringify(args)}`);

  const executable = async (provider: Provider, path: string) => {
    await f.gw.api.saveProviderInstance({
      harness: provider,
      id: "native",
      kind: ProviderProfileKind.NATIVE,
      runtime: { binaryPath: path },
    });
    const version = (await f.gw.api.getOverview({})).workers.find((w) => w.id === f.workerId)!.configVersion;
    await eventually(
      async () => f.host.config?.version,
      (v) => v === version,
    );
  };

  return {
    ...f,
    get gw() {
      return f.gw;
    },
    get host() {
      return f.host;
    },
    add,
    read,
    send,
    settled,
    waitForThreadReport,
    tool,
    executable,
  };
}

export type HarnessBots = Awaited<ReturnType<typeof harnessBots>>;
