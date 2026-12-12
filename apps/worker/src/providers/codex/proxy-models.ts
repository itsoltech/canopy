import { pickDefaultEffort } from "../default-effort.ts";
import { jsonObject, jsonString } from "../json.ts";
import { codexProxyModels, proxyGet, proxyModels, type ModelInit } from "../models.ts";

/** CLIProxyAPI serves Codex metadata only when the request names the CLI version. */
export async function listCodexProxyModels(
  profile: Parameters<typeof proxyModels>[0],
  catalog: readonly ModelInit[],
  userAgent: string,
  configured?: string,
): Promise<ModelInit[]> {
  const models = codexProxyModels(catalog, await proxyModels(profile));
  const version = /^[^\s/]+\/(\d+\.\d+\.\d+)(?:\s|$)/u.exec(userAgent)?.[1];

  if (!version || models.every((model) => model.efforts?.length)) return models;

  const response = await proxyGet(profile, `v1/models?client_version=${version}`, fetch).catch(() => undefined);
  const rows = response?.["models"];

  if (!Array.isArray(rows)) return models;
  const byId = new Map(models.map((model) => [model.id, model]));

  for (const row of rows) {
    const entry = jsonObject(row);
    const model = byId.get(jsonString(entry?.["slug"]));
    const levels = entry?.["supported_reasoning_levels"];

    if (!model || model.efforts?.length || !Array.isArray(levels)) continue;

    const efforts = [
      ...new Set(
        levels
          .map((level) => jsonString(jsonObject(level)?.["effort"]))
          .filter((id) => /^[a-z][a-z0-9_-]{0,39}$/.test(id)),
      ),
    ];

    if (!efforts.length) continue;
    model.efforts = efforts;
    const preferred = pickDefaultEffort(efforts, configured, jsonString(entry?.["default_reasoning_level"]));

    if (preferred) model.defaultEffort = preferred;
  }

  return models;
}
