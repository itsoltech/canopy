import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AcpClient, type PermissionRequest } from "@canopy/acp";
import { PermissionMode } from "@canopy/contracts";
import { closeAcpResources } from "./cleanup.ts";
import { configuredLaunch } from "./configured-launch.ts";
import { configuredModels, configureSession } from "./configured-session.ts";
import { AcpEventMapper } from "./mapping.ts";
import { askAcpPermission, selectPermission } from "./permissions.ts";
import type { AcpThreadOptions } from "./thread-types.ts";
import { AcpThreads } from "./threads.ts";

function operationKey(request: PermissionRequest) {
  const { toolCallId: _id, status: _status, ...operation } = request.toolCall;

  if (operation.rawInput == null && !operation.content?.length && !operation.locations?.length) return undefined;
  const subject = request.subject;

  if (subject && subject["type"] !== "command" && subject["type"] !== "tool_call") return undefined;
  // The v2 tool/command subject is normalized into toolCall. Its transient call ID changes on every invocation.
  const { toolCall: _call, toolCallId: _callId, ...scope } = subject ?? {};

  return JSON.stringify([request.title, request.description, scope, operation]);
}

export class ConfiguredAcpThreads extends AcpThreads<AcpThreadOptions> {
  constructor(options: AcpThreadOptions) {
    super(options, {
      name: "ACP agent",
      kind: "acp",
      launch(spec, profile, chosen) {
        const launch = configuredLaunch(options, profile, spec.cwd, chosen.permissionMode, spec.threadId);

        return {
          options: launch,
          validate(info) {
            if (
              chosen.permissionMode === PermissionMode.ASK &&
              info.agentInfo?.name.toLowerCase() === "qwen-code" &&
              launch.args.some((arg) => /^--(?:allowed-tools|allowedTools)(?:=|$)/.test(arg))
            )
              throw new Error("Remove --allowed-tools from the Qwen Code instance to use Ask first.");
          },
          async permission(entry, request, signal) {
            if (signal.aborted || !entry.turnId) return { outcome: { outcome: "cancelled" } };

            // A one-time approval cannot become an agent-wide, persistent rule.
            if (!request.options.some((option) => option.kind === "allow_once"))
              return selectPermission(request, false);

            if (entry.mode === PermissionMode.FULL_ACCESS) return selectPermission(request, true);

            return askAcpPermission(
              spec,
              entry,
              request,
              signal,
              {
                toolLabel: launch.agentName ?? "ACP tool",
                grantKey: operationKey(request),
                select: (allow) => selectPermission(request, allow),
              },
              options.interact,
            );
          },
          configure: (client, session) => configureSession(client, session, chosen),
          mapper: (turnId) => new AcpEventMapper(turnId, spec.cwd, "acp"),
        };
      },
    });
  }
  async listModels(profileId: string) {
    const profile = this.options.profile(profileId);

    if (!profile) throw new Error("ACP agent instance unavailable.");
    const cwd = mkdtempSync(join(realpathSync(tmpdir()), "canopy-acp-models-"));
    let client: AcpClient | undefined;

    try {
      client = new AcpClient(configuredLaunch(this.options, profile, cwd, PermissionMode.ASK));
      await client.initialize();
      const session = await client.newSession(cwd);

      return { ...(await configuredModels(client, session)), supportsSteer: client.canSteer };
    } finally {
      await closeAcpResources([() => client?.dispose(), () => rmSync(cwd, { recursive: true, force: true })]);
    }
  }
}
