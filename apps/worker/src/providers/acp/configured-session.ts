import { AcpError, sessionSelect, type AcpClient, type SessionConfig, type SessionResult } from "@canopy/acp";
import { PermissionMode } from "@canopy/contracts";
import type { ModelInit } from "../models.ts";
import type { AcpSettings } from "./thread-types.ts";

const vibe = "@mistralai/mistral-vibe";

function selector(session: SessionConfig, category: string) {
  // fx exposes the provider before the model and gives both the ACP model category.
  if (
    category === "model" &&
    session.configOptions?.some((option) => option.id === "provider" && option.category === "model")
  ) {
    const model = session.configOptions.find((option) => option.id === "model" && option.type === "select");

    if (model) return sessionSelect({ configOptions: [model] }, category);
  }

  return category === "thought_level"
    ? (sessionSelect(session, category, "effort") ??
        sessionSelect(session, category, "reasoning_effort") ??
        sessionSelect(session, category) ??
        sessionSelect(session, "thinking"))
    : sessionSelect(session, category);
}

async function select(client: AcpClient, session: SessionResult, category: string, value: string): Promise<void> {
  const option = selector(session, category);
  const label = category === "thought_level" ? "reasoning effort" : category;

  if (!option?.options.some((choice) => choice.value === value))
    throw new Error(`The ACP agent does not offer the selected ${label} in this session.`);

  if (option.currentValue === value) return;

  const result = await client.setConfigOption(session.sessionId, option.id, value);

  if (selector(result, category)?.currentValue !== value)
    throw new Error(`The ACP agent did not apply the selected ${label}.`);
  session.configOptions = result.configOptions;
}

export async function configureSession(
  client: AcpClient,
  session: SessionResult,
  settings: AcpSettings,
): Promise<void> {
  if (settings.model) {
    if (!selector(session, "model") && session.models) {
      const legacy = session.models;

      if (!legacy.availableModels.some((model) => model.modelId === settings.model))
        throw new Error("The ACP agent does not offer the selected model in this session.");

      if (legacy.currentModelId !== settings.model) {
        // The legacy response doesn't establish the newly selected model's effort options.
        if (settings.effort) throw new Error("The ACP agent did not report reasoning efforts for the selected model.");
        await client.setModel(session.sessionId, settings.model);
        legacy.currentModelId = settings.model;
      }
    } else await select(client, session, "model", settings.model);
  }

  if (settings.effort) await select(client, session, "thought_level", settings.effort);

  if (settings.permissionMode !== PermissionMode.ASK) return;
  const agent = client.capabilities?.agentInfo?.name.toLowerCase();
  const mode = selector(session, "mode")?.currentValue;

  // fx persists changes made with set_config_option(mode) to the device user's settings. The launch flag
  // overrides that preference on both new and restored sessions without writing to it.
  if (agent === "fx" && mode !== "ask") {
    throw new Error("The fx session must confirm Ask mode. Launch fx acp with --permission-mode ask.");
  }

  if (agent === vibe || agent === "qwen-code") {
    // Qwen's Plan forbids edits. Keep it on a loaded session or when set by the native profile.
    if (agent === "qwen-code" && mode === "plan") return select(client, session, "mode", "plan");
    const known = agent === vibe ? ["ask", "accept-edits", "auto-approve"] : ["default", "auto-edit", "auto", "yolo"];

    // A custom or newly introduced policy may be stricter. Do not replace it with a more permissive one.
    if (!mode || !known.includes(mode))
      throw new Error("The ACP agent's current approval mode is unrecognized. Ask first requires a known mode.");
    await select(client, session, "mode", agent === vibe ? "ask" : "default");
  } else if (agent === "copilot") {
    const prefix = "https://agentclientprotocol.com/protocol/session-modes#";

    if (mode === `${prefix}autopilot`) await select(client, session, "mode", `${prefix}agent`);
    // Copilot exposes a session-scoped manual policy even when startup settings enabled assisted or allow-all.
    await select(client, session, "allow_all", "off");
  }
}

function efforts(session: SessionConfig, isDefault: boolean): Pick<ModelInit, "efforts" | "defaultEffort"> {
  const option = selector(session, "thought_level");

  if (!option) return {};
  const choices = option.options.map((entry) => entry.value);

  return {
    efforts: choices,
    ...(isDefault && choices.includes(option.currentValue) && { defaultEffort: option.currentValue }),
  };
}

/** Query each model's own selector in a fresh, unprompted session. A model change can replace every effort option. */
export async function configuredModels(
  client: AcpClient,
  session: SessionResult,
): Promise<{ models: ModelInit[]; detail?: string }> {
  const choice = selector(session, "model");

  if (!choice) {
    return {
      models:
        session.models?.availableModels.map((model) => ({
          id: model.modelId,
          displayName: model.name,
          description: model.description ?? "",
          isDefault: model.modelId === session.models?.currentModelId,
          ...(model.modelId === session.models?.currentModelId && efforts(session, true)),
        })) ?? [],
    };
  }

  const models: ModelInit[] = [];
  const defaultEfforts = efforts(session, true);
  // Vibe persists model changes from this disposable session to the device user's config.toml.
  const probeOtherModels = client.capabilities?.agentInfo?.name.toLowerCase() !== vibe;
  let detail = "";

  for (const option of choice.options) {
    const isDefault = choice.currentValue === option.value;
    let levels = isDefault ? defaultEfforts : {};

    if (!isDefault && probeOtherModels) {
      try {
        await select(client, session, "model", option.value);
      } catch (error) {
        // An advertised choice may be unavailable to the account, e.g. Copilot Auto with a local provider.
        if (error instanceof AcpError && (error.code === -32602 || error.code === -32603)) {
          detail ||= `The ACP agent could not select ${option.name} during model discovery.`;
          continue;
        }

        throw error;
      }

      levels = efforts(session, false);
    }

    models.push({
      id: option.value,
      displayName: option.name,
      description: option.description ?? "",
      isDefault,
      ...levels,
    });
  }

  return { models, ...(detail && { detail }) };
}
