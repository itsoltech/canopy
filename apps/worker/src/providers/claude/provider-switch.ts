import { bindClaudeNativeHome, hasClaudeSessionHistory, rememberClaudeSession } from "./session-state.ts";
import { mkdirSync, realpathSync } from "node:fs";
import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { AsyncChannel } from "@canopy/transport";
import type { ThreadSpec } from "@canopy/contracts";
import { Effect } from "effect";
import { copyClaudeSession } from "./provider-copy.ts";
import { goalVerdictOf } from "./session-io.ts";
import { isString, jsonObject } from "../json.ts";
import { lines, parseLine, sourceStat, tailLines } from "../../import/read.ts";
import type { claudeRuntime } from "./session-runtime.ts";
import { transcriptPath } from "./transcript.ts";
import { claudeSandboxProfile, checkClaudeSandboxStartup, preflightClaudeSandbox } from "./sandbox-profile.ts";
import { claudeQueryConfiguration } from "./query-configuration.ts";
import type { ResolvedProfile } from "../profiles.ts";
import { fail, type ClaudeInstanceRuntime, type ClaudeThreadContext } from "./thread-types.ts";
import {
  activeProjectAgentPolicy,
  checkClaudeProjectAgentStartup,
  claudeProjectAgentPolicy,
} from "./project-agent-policy.ts";
import { claudeProjectAgentSkills } from "./project-agent-skills.ts";
import { claudePermissions } from "./permissions.ts";

/** A fresh session always belongs to the target's configuration home. SDK queries take its login from that runtime. */
export function prepareClaudeProvider(
  ctx: ClaudeThreadContext,
  runtime: ReturnType<typeof claudeRuntime>,
  spec: ThreadSpec,
  candidate: string,
) {
  return Effect.tryPromise({
    catch: fail(spec.threadId, "prepare provider"),
    try: async () => {
      const profile = ctx.options.profile(spec.providerProfileId);

      if (!profile) throw new Error("The selected Claude profile is unavailable.");
      const sandbox = claudeSandboxProfile(spec.sandboxProfile, spec.permissionMode);
      const selected = runtime.runtimeOf(profile, spec);
      mkdirSync(selected.home, { recursive: true, mode: 0o700 });
      const home = realpathSync(selected.home);
      const journal = ctx.journal;
      const policy = activeProjectAgentPolicy(spec.agentToolPolicy);

      if (sandbox || policy)
        await verifyConfiguration(ctx, runtime, selected, profile, spec, {
          allowedDomains: sandbox?.profile.allowedDomains,
          policy,
        });

      if (
        candidate &&
        (await Effect.runPromise(hasClaudeSessionHistory(journal, spec.threadId, candidate))) &&
        !(await Effect.runPromise(journal.hasProjectSecretHistory(spec.threadId, candidate)))
      ) {
        const bound = await runtime.homes.lookup(spec.threadId, candidate);

        const reusable = await (async () => {
          if (!bound) return;
          const root = realpathSync(bound);
          const path = transcriptPath(root, candidate, true);

          if (!path) return;
          const file = { root, path };
          const stat = sourceStat(file);
          const last = await Effect.runPromise(journal.lastNativeTurn(spec.threadId, "claude", candidate));

          if (stat.nlink !== 1 || !last) return;

          // The SDK does not expose a cold session's evaluator state.
          for (const line of lines(file, 0, stat.size)) {
            if (goalVerdictOf(line.text)) return;

            if (line.text.includes("/goal")) {
              const row = parseLine(line.text);
              const content = jsonObject(row?.["message"])?.["content"];

              if (
                row?.["type"] === "user" &&
                isString(content) &&
                /^(?:\/goal(?:\s|$)|<command-name>\/goal<)/u.test(content)
              )
                return;
            }
          }

          const entry = tailLines(file, 1024 * 1024, stat.size)
            .map(parseLine)
            .findLast((row) => row?.["type"] === "assistant" || row?.["type"] === "user");

          if (entry?.["uuid"] !== last || !(await runtime.sessionExists(candidate, root))) return;

          if (root === home) return candidate;

          if (selected.platformHome && realpathSync(selected.platformHome) !== home) return;

          return copyClaudeSession(runtime, root, home, candidate);
        })().catch(() => undefined);

        if (reusable && (await runtime.sessionExists(reusable, home))) {
          await Effect.runPromise(bindClaudeNativeHome(journal, spec.threadId, reusable, home));
          await Effect.runPromise(rememberClaudeSession(journal, spec.threadId, reusable));

          return { providerThreadId: reusable, resumed: true };
        }
      }

      const id = Bun.randomUUIDv7();
      await Effect.runPromise(bindClaudeNativeHome(journal, spec.threadId, id, home));
      await Effect.runPromise(rememberClaudeSession(journal, spec.threadId, id, true));

      return { providerThreadId: id, resumed: false };
    },
  });
}

/** Initialize the required settings on the selected account before confirming the switch, without sending a prompt. */
async function verifyConfiguration(
  ctx: ClaudeThreadContext,
  runtime: ReturnType<typeof claudeRuntime>,
  instance: ClaudeInstanceRuntime,
  profile: ResolvedProfile,
  spec: ThreadSpec,
  { allowedDomains, policy }: { allowedDomains: string[] | undefined; policy: ThreadSpec["agentToolPolicy"] },
) {
  const launch = { ...runtime.queryRuntime(profile, instance), ...claudePermissions(spec.permissionMode).options };
  const role = claudeProjectAgentPolicy(policy, launch, ctx.options.nativeTools, !!allowedDomains);

  const configuration = await claudeQueryConfiguration(
    instance,
    spec.cwd,
    spec.scratch,
    ctx.options.baseEnv,
    launch,
    spec.serviceTier || "default",
    { allowedDomains, passive: true },
  );

  const abort = new AbortController();
  const prompt = new AsyncChannel<SDKUserMessage>();

  try {
    const options = {
      ...configuration.options,
      cwd: spec.cwd,
      abortController: abort,
      persistSession: false,
      strictMcpConfig: true,
      mcpServers: {},
      ...role.toolOptions,
    };

    if (policy?.skills.length)
      claudeProjectAgentSkills(policy.skills, spec.cwd, instance.home, configuration.options.plugins, !!allowedDomains);
    const version = allowedDomains && (await preflightClaudeSandbox(options, instance, allowedDomains, runtime.inHome));
    const q = query({ prompt, options });

    try {
      if (version) await checkClaudeSandboxStartup(q, version, abort);

      if (policy) await checkClaudeProjectAgentStartup(q, policy.skills, !!allowedDomains);
    } finally {
      q.close();
    }
  } finally {
    abort.abort();
    prompt.close();
    await configuration.close();
  }
}
