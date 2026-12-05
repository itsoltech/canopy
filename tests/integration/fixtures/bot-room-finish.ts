import type { CommandHandler } from "../support/scripted-worker.ts";
import { expect } from "bun:test";
import { Provider, type RunBotTurn, type ui } from "@canopy/contracts";
import { workerCapabilities } from "../../../apps/worker/src/capabilities.ts";
import { eventually, type ScriptedTestGateway } from "../support/gateway.ts";
import { startScriptedSqliteTestGateway } from "../support/gateway-sqlite.ts";

export async function finishGateway() {
  const gw = await startScriptedSqliteTestGateway({
    worker: { hello: { capabilities: workerCapabilities({ localWorker: false, fullAccess: false }) } },
  });

  gw.core.bots.start();

  return gw;
}

export async function member(gw: ScriptedTestGateway, name: string, files = false) {
  return (
    await gw.api.createBot({
      clientRequestId: crypto.randomUUID(),
      configuration: {
        name,
        shape: "round",
        color: "#238659",
        provider: Provider.CODEX,
        providerInstance: "native",
        workerId: gw.workerId,
        model: "gpt-6.1-sol",
        effort: "low",
        webAccess: false,
        files,
        approvalPolicy: "full_auto",
      },
    })
  ).bot!.id;
}

export function dispatched(gw: ScriptedTestGateway, bot: string) {
  return gw.worker.commands.flatMap((c) => (c.case === "runBotTurn" && c.value.botId === bot ? [c.value] : []));
}

export async function waitForTurn(gw: ScriptedTestGateway, bot: string, index = 0): Promise<RunBotTurn> {
  const command = await eventually(async () => dispatched(gw, bot)[index], Boolean, 8_000);

  if (!command) throw new Error(`The worker did not receive turn ${index + 1} for this bot`);
  gw.worker.emit(bot, command.turnId, { case: "turnStarted", value: { providerTurnRef: command.turnId } });

  return command;
}

export async function roomView(
  gw: ScriptedTestGateway,
  roomId: string,
  ready: (view: ui.BotRoomView) => boolean,
  timeout = 8_000,
) {
  const view = await eventually(() => gw.api.getBotRoom({ roomId }), ready, timeout);
  expect(ready(view)).toBe(true);

  return view;
}

export function holdCheck(gw: ScriptedTestGateway) {
  type Reply = Parameters<CommandHandler>[1];

  const pending: { prompt: string; reply: Reply }[] = [];
  gw.worker.handlers.set("generateText", (cmd, reply, id) => {
    if (!id?.startsWith("finish-check/") || !("prompt" in cmd)) {
      reply(false);

      return;
    }

    pending.push({ prompt: cmd.prompt, reply });
  });

  return async (containing = "") => {
    const held = await eventually(
      async () => pending.find((entry) => entry.prompt.includes(containing)),
      Boolean,
      10_000,
    );

    if (!held) throw new Error("The finish check did not reach the worker");

    return held;
  };
}
