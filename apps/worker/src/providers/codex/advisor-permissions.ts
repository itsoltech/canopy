import { codexPolicyFiles } from "./advisor-policy-files.ts";
import { isJsonObject, jsonObject, jsonString } from "../json.ts";
import type { JsonObject } from "@canopy/domain";
import { confirmsVoicePermissions } from "./permissions.ts";
import type { ServerNotification, v2 } from "@canopy/codex-protocol";
import type { PermissionMode, ThreadSpec } from "@canopy/contracts";
import { Effect, Option, Schema } from "effect";
import type { CodexThreadContext, Entry } from "./thread-types.ts";

const sandbox = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.Struct({ type: Schema.Literal("readOnly"), networkAccess: Schema.Boolean }),
    Schema.Struct({
      type: Schema.Literal("workspaceWrite"),
      writableRoots: Schema.Array(Schema.String),
      networkAccess: Schema.Boolean,
      excludeTmpdirEnvVar: Schema.Boolean,
      excludeSlashTmp: Schema.Boolean,
    }),
    Schema.Struct({ type: Schema.Literal("dangerFullAccess") }),
  ]),
);

const profiles = new Map([
  ["readOnly", ":read-only"],
  ["workspaceWrite", ":workspace"],
  ["dangerFullAccess", ":danger-full-access"],
]);

type ReadSettings = Pick<v2.ThreadStartResponse, "cwd" | "activePermissionProfile" | "sandbox" | "approvalPolicy">;

/** Explicit legacy sandbox overrides have null provenance. A missing field is an unknown older wire shape. */
function builtinReadScope(cwd: string, response: ReadSettings): boolean {
  const { activePermissionProfile: profile, sandbox: policy, approvalPolicy } = response;

  if (response.cwd !== cwd || Option.isNone(sandbox(policy, { onExcessProperty: "error" }))) return false;

  return (
    (approvalPolicy === "never" || approvalPolicy === "on-request") &&
    (profile === null || (profile?.id === profiles.get(policy.type) && profile?.extends === null))
  );
}

export function localReadScope(
  cwd: string,
  response: v2.ThreadStartResponse | v2.ThreadResumeResponse | v2.ThreadForkResponse,
) {
  const environments = response.thread.environments;

  return (
    environments?.length === 1 &&
    environments[0]?.environmentId === "local" &&
    environments[0].cwd === cwd &&
    environments[0].runtimeWorkspaceRoots?.includes(cwd) === true &&
    builtinReadScope(cwd, response)
  );
}

export function observeCodexScope(entry: Entry, notification: ServerNotification) {
  if (notification.method === "thread/settings/updated") {
    const { sandboxPolicy, ...settings } = notification.params.threadSettings;

    // A settings update does not attest the thread's execution environment. Only a fresh start/resume can rebind it.
    if (!builtinReadScope(entry.cwd, { ...settings, sandbox: sandboxPolicy })) entry.builtinReadScope = false;

    if (
      entry.shellScope &&
      (settings.collaborationMode?.mode === "plan" ||
        !confirmsVoicePermissions(entry.shellScope.mode, { ...settings, sandbox: sandboxPolicy }))
    )
      entry.shellScope = undefined;
  }

  if (
    notification.method === "thread/closed" ||
    (notification.method === "hook/started" &&
      (entry.advisorPolicy || !entry.shellScope?.matchesHook?.(notification.params.run))) ||
    notification.method === "thread/environment/disconnected" ||
    (notification.method === "thread/environment/connected" && notification.params.environmentId !== "local")
  )
    entry.builtinReadScope = false;

  if (
    !entry.builtinReadScope ||
    (notification.method === "turn/started" && entry.advisorReadTurn?.nativeId !== notification.params.turn.id)
  )
    delete entry.advisorReadTurn;
}

export function codexAdvisorScope(ctx: CodexThreadContext, spec: ThreadSpec) {
  if (!spec.advisor?.model || spec.sandboxProfile) return Effect.succeed(undefined);

  return codexPolicyScope(ctx, spec.cwd, "advisor");
}

function permitsShell(config: JsonObject) {
  const profile = jsonString(config["profile"]);
  const selected = profile ? jsonObject(jsonObject(config["profiles"])?.[profile]) : undefined;

  for (const settings of [config, selected]) {
    if (!settings) continue;
    const env = settings["shell_environment_policy"];

    // The CLI reports a table of null defaults even in a fresh private home.
    if (env != null && (!isJsonObject(env) || Object.values(env).some((value) => value != null))) return false;

    if (settings["rules"] != null || settings["shell_tool"] === false) return false;
  }

  return (
    jsonObject(selected?.["features"])?.["shell_tool"] !== false &&
    selected?.["hooks"] == null &&
    selected?.["permissions"] == null &&
    selected?.["default_permissions"] == null
  );
}

/** Host tools cannot reproduce native exec rules, managed policy or tool hooks. */
export function codexPolicyScope(ctx: CodexThreadContext, cwd: string, use: "shell" | "advisor") {
  return Effect.all(
    [
      ctx.codex.request("config/read", { cwd, includeLayers: true }),
      ctx.codex.request("configRequirements/read", null),
      ctx.codex.request("hooks/list", { cwds: [cwd] }),
    ],
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map(([effective, managed, hooks]) => {
      const { config, layers } = effective;
      const feature = config?.["features"];

      // A loaded named/managed policy or a tool hook may restrict reads that the legacy sandbox summary omits.
      const allowed =
        Schema.is(Schema.JsonObject)(config) &&
        config["permissions"] == null &&
        config["default_permissions"] == null &&
        config["hooks"] == null &&
        (!feature || (Schema.is(Schema.JsonObject)(feature) && feature["shell_tool"] !== false)) &&
        (use === "advisor" || permitsShell(config)) &&
        managed?.requirements === null &&
        hooks?.data?.length === 1 &&
        hooks.data[0]?.cwd === cwd &&
        hooks.data[0].warnings?.length === 0 &&
        hooks.data[0].errors?.length === 0 &&
        hooks.data[0].hooks?.every((hook) => hook.enabled === false) === true;

      return allowed ? codexPolicyFiles(layers, cwd, use) : undefined;
    }),
    Effect.timeout("2 seconds"),
    Effect.catchCause(() => Effect.succeed(undefined)),
  );
}

export function advisorTurnPolicy(
  ctx: CodexThreadContext,
  entry: Entry,
  spec: ThreadSpec,
  turnId: string,
  mode: PermissionMode,
) {
  delete entry.advisorReadTurn;

  if (!entry.builtinReadScope || !entry.advisorPolicy?.()) return Effect.succeed(undefined);

  return codexAdvisorScope(ctx, spec).pipe(
    Effect.map(
      (current) =>
        current && {
          turnId,
          binding: spec.providerBindingId,
          profile: spec.providerProfileId,
          mode,
          current,
        },
    ),
  );
}

export interface AdvisorReadTurn {
  current: () => boolean;
  turnId: string;
  nativeId: string;
  binding: string;
  profile: string;
  mode: PermissionMode;
}

export function acceptsAdvisorTurn(ctx: CodexThreadContext, spec: ThreadSpec, turnId: string): boolean {
  const entry = ctx.byPlatform.get(spec.threadId);
  const grant = entry?.advisorReadTurn;

  return (
    !!entry &&
    !!grant &&
    !ctx.failure &&
    !entry.pendingBinding &&
    ctx.byCodex.get(entry.codexId) === entry &&
    entry.builtinReadScope &&
    !entry.sandboxProfile &&
    !entry.sandboxProfileInvalid &&
    entry.cwd === spec.cwd &&
    (!spec.providerThreadId || spec.providerThreadId === entry.codexId) &&
    grant.turnId === turnId &&
    entry.platformToCodex.get(turnId) === grant.nativeId &&
    grant.binding === spec.providerBindingId &&
    grant.profile === spec.providerProfileId &&
    grant.mode === spec.permissionMode &&
    entry.advisorPolicy?.() === true &&
    grant.current()
  );
}
