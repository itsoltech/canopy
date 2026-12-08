import { Provider, type bots } from "@canopy/contracts";
import { mascotGenerationPrompt, maxMascotPromptLength, parseGeneratedMascotShape } from "@canopy/domain/bot-mascot";
import { supportsIsolatedRuns } from "@canopy/domain/harnesses";
import { Code, ConnectError } from "@connectrpc/connect";
import { botConfiguration } from "../bots/store.ts";
import { NotFound } from "../store/errors.ts";
import { moduleDisabledMessage, ownerModuleEnabled } from "../store/module-access.ts";
import { isUuid } from "../store/uuid.ts";
import { accountGeneration } from "../usage/generation.ts";
import { coreState, InvalidError, UnavailableError } from "./core-context.ts";
import { coreWorkers } from "./core-providers.ts";
import type { GatewayCore } from "./core.ts";

type Selection = Pick<bots.BotConfiguration, "provider" | "providerInstance" | "workerId" | "model" | "effort">;

async function selection(core: GatewayCore, owner: string, request: bots.GenerateBotMascotRequest): Promise<Selection> {
  if (!request.botId) return request;
  const { botId, provider, providerInstance, workerId, model, effort } = request;

  if (provider !== Provider.UNSPECIFIED || providerInstance || workerId || model || effort)
    throw new InvalidError("Use the saved bot or a draft model selection.");

  if (!isUuid(botId)) throw new NotFound("bot not found");
  const bot = await core.bots.run((s) => s.owned(owner, botId.toLowerCase()));

  if (bot.moved_to) throw new InvalidError("This bot is moving to another computer.");

  return botConfiguration(bot);
}

async function target(core: GatewayCore, config: Selection) {
  const candidates = (await coreWorkers(core)).flatMap((worker) => {
    if (
      !worker.online ||
      (config.workerId && worker.id !== config.workerId.toLowerCase()) ||
      worker.appliedVersion !== worker.configVersion
    )
      return [];

    const connection = core.link.connections.get(worker.id);

    return connection?.isOpen &&
      connection.hello.capabilities.includes("generate_text") &&
      worker.providerInstances.some(
        (i) => i.harness === config.provider && i.id === config.providerInstance && i.enabled && i.available,
      )
      ? [{ worker, connection }]
      : [];
  });

  const desktop =
    core.role === "desktop" && candidates.find(({ connection }) => connection.hello.environmentKind === "desktop");

  const selected = desktop || candidates[0];

  if (!selected) throw new UnavailableError("Connect a worker with this provider instance to generate a mascot.");

  return selected;
}

async function generate(core: GatewayCore, owner: string, request: bots.GenerateBotMascotRequest, signal: AbortSignal) {
  signal.throwIfAborted();
  const { actions, options } = core[coreState];
  const description = request.prompt.trim();

  if (!description || request.prompt.length > maxMascotPromptLength)
    throw new InvalidError(`Describe the mascot in 1 to ${maxMascotPromptLength} characters.`);

  const config = await selection(core, owner, request);
  const { provider, providerInstance: profileId, model, effort } = config;

  if (!supportsIsolatedRuns(provider) || !profileId || !model.trim() || model.length > 200 || effort.length > 40)
    throw new InvalidError("Choose a provider instance and model for the mascot.");

  const { worker, connection } = await target(core, config);
  const id = Bun.randomUUIDv7();

  const cancel = () => {
    if (connection.hello.capabilities.includes("cancel_text_generation_v1"))
      void connection.sendCommand({ case: "cancelTextGeneration", value: { commandId: id } }).catch(() => {});
  };

  signal.addEventListener("abort", cancel, { once: true });

  try {
    if (!(await actions.run(ownerModuleEnabled(owner, "bots"))))
      throw new ConnectError(moduleDisabledMessage("bots"), Code.FailedPrecondition);
    signal.throwIfAborted();

    if (
      options.relocation?.draining ||
      core.updates.draining ||
      !connection.isOpen ||
      core.link.connections.get(worker.id) !== connection
    )
      throw new UnavailableError("The gateway or worker is unavailable. Try again.");

    const result = await connection
      .sendCommand(
        {
          case: "generateText",
          value: { provider, profileId, model, effort, prompt: mascotGenerationPrompt(description) },
        },
        32_000,
        id,
        undefined,
        undefined,
        signal,
      )
      .catch(() => undefined);

    if (result) await accountGeneration(options.runtime, owner, provider, model, result, worker);
    else if (!signal.aborted) cancel();
    signal.throwIfAborted();

    if (!result?.ok) throw new UnavailableError("The model could not generate a mascot. Try again.");

    const shape = parseGeneratedMascotShape(result.generatedText);

    if (!shape) throw new UnavailableError("The model returned an invalid mascot. Try a simpler shape.");

    return shape;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export function generateBotMascot(
  core: GatewayCore,
  owner: string,
  request: bots.GenerateBotMascotRequest,
  caller: AbortSignal,
) {
  if (owner !== core[coreState].options.userId)
    throw new ConnectError("Only the gateway owner can generate a mascot.", Code.PermissionDenied);

  return core.bots.runGeneration(async (shutdown) => {
    const signal = AbortSignal.any([caller, shutdown, core[coreState].moduleStreams.bots.signal]);

    try {
      return await generate(core, owner, request, signal);
    } catch (error) {
      if (signal.aborted) throw new ConnectError("Mascot generation cancelled.", Code.Canceled);
      throw error;
    }
  });
}
