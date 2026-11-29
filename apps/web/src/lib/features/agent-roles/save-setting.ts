import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import type { SettingsState } from "#lib/features/settings/settings-state.svelte.ts";
import { HttpError, requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";

/**
 * Saves only the agent roles opt-in (UpdateUserSettings / UpdateProjectSettings `agent_roles_enabled`): the gateway
 * keeps it apart from the rest of the thread defaults, so older clients writing those never reset it. `undefined`
 * clears a project's override (inherit your default) or your default (off). Shows the change at once; a conflict
 * reloads and retries once, a failure reloads what the gateway has.
 */
export async function saveAgentRolesEnabled(
  settings: SettingsState,
  projectId: string | undefined,
  enabled: boolean | undefined,
): Promise<void> {
  show(settings, projectId, enabled);

  for (let attempt = 0; ; attempt++) {
    try {
      await write(settings, projectId, enabled);

      return;
    } catch (cause) {
      await settings.reload().catch(() => undefined);

      if (cause instanceof HttpError && cause.status === 409 && attempt === 0) {
        show(settings, projectId, enabled);
        continue;
      }

      settings.notice = {
        tone: "error",
        text: `Could not save the change: ${cause instanceof Error ? cause.message : "unknown error"}`,
      };

      return;
    }
  }
}

function show(settings: SettingsState, projectId: string | undefined, enabled: boolean | undefined) {
  if (!projectId) {
    const threadDefaults = create(ui.ThreadDefaultsSchema, { ...settings.threadDefaults, agentRolesEnabled: enabled });
    settings.user = { ...settings.user, threadDefaults };

    return;
  }

  const known = settings.projects.get(projectId) ?? create(ui.ProjectSettingsSchema, { projectId });

  const threadDefaults = create(ui.ThreadDefaultsSchema, {
    ...settings.projectDefaults(projectId),
    agentRolesEnabled: enabled,
  });

  settings.projects = new Map(settings.projects).set(projectId, { ...known, threadDefaults });
}

async function write(settings: SettingsState, projectId: string | undefined, enabled: boolean | undefined) {
  if (!projectId) {
    const body = create(ui.UpdateUserSettingsRequestSchema, {
      agentRolesEnabled: enabled ?? false,
      expectedVersion: settings.user.version,
    });

    const saved = decode(
      ui.UpdateUserSettingsResponseSchema,
      await requestJson("PUT", "/api/settings/user", encode(ui.UpdateUserSettingsRequestSchema, body)),
    ).settings;

    if (saved) settings.apply(create(ui.OverviewUpdateSchema, { change: { case: "userSettings", value: saved } }));

    return;
  }

  const body = create(ui.UpdateProjectSettingsRequestSchema, {
    projectId,
    ...(enabled === undefined ? { clearAgentRolesEnabled: true } : { agentRolesEnabled: enabled }),
    expectedVersion: settings.projects.get(projectId)?.version ?? 0n,
  });

  const saved = decode(
    ui.UpdateProjectSettingsResponseSchema,
    await requestJson(
      "PUT",
      `/api/settings/projects/${encodeURIComponent(projectId)}`,
      encode(ui.UpdateProjectSettingsRequestSchema, body),
    ),
  ).settings;

  if (saved) settings.apply(create(ui.OverviewUpdateSchema, { change: { case: "projectSettings", value: saved } }));
}
