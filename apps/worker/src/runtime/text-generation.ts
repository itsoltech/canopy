import { Journal } from "../journal/index.ts";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { Provider, UsageSchema, type Usage, type Command, type GenerateText } from "@canopy/contracts";
import { mascotReferenceImageError } from "@canopy/domain/bot-mascot";
import { Match } from "effect";
import { instanceShadowHome, type AppliedConfig } from "../config/remote.ts";
import { forModel } from "../images/normalize.ts";
import { codexAppServerLaunch } from "../providers/codex/launch.ts";
import { directCodexHome } from "../providers/codex/home.ts";
import { generateGrokText, GrokTextImageError } from "../providers/grok/generate-text.ts";
import { CodexTextError, generateClaudeText, generateCodexText, type TextInput } from "../providers/generate-text.ts";
import { claudeProfileOptions } from "../providers/claude/profile.ts";
import { prepareClaudeHome } from "../providers/claude/home.ts";
import type { ResolvedProfile } from "../providers/profiles.ts";

import { CommandError, usableBy, type CommandOutput } from "./host-types.ts";
import type { HostContext } from "./host-context.ts";

const TEXT_GENERATION_TIMEOUT_MS = 30_000;
const MAX_REFERENCE_IMAGE_PIXELS = 4096 ** 2;

async function decodeReferenceImage(bytes: Uint8Array) {
  const error = mascotReferenceImageError(bytes);

  if (error) throw new CommandError("INVALID_REFERENCE_IMAGE", error, true);

  try {
    return await forModel(bytes, MAX_REFERENCE_IMAGE_PIXELS);
  } catch {
    throw new CommandError("INVALID_REFERENCE_IMAGE", "Could not read the reference image", true);
  }
}

/** Register before journal/storage/CLI admission. A queued request must expire with its gateway waiter too. */
export async function trackGeneration<T>(
  requests: Map<string, AbortController>,
  id: string,
  run: () => Promise<T>,
  deadlineMs?: bigint,
) {
  const abort = new AbortController();
  requests.set(id, abort);

  const remaining =
    deadlineMs === undefined
      ? TEXT_GENERATION_TIMEOUT_MS
      : Math.min(TEXT_GENERATION_TIMEOUT_MS, Number(deadlineMs) - Date.now());

  if (remaining <= 0) abort.abort();
  const timer = setTimeout(() => abort.abort(), Math.max(remaining, 0));

  try {
    return await run();
  } finally {
    clearTimeout(timer);
    requests.delete(id);
  }
}

export class TextGeneration {
  constructor(readonly ctx: HostContext) {}
  async generateText(
    kind: Extract<Command["kind"], { case: "generateText" }>,
    config: AppliedConfig,
    commandId: string,
  ): Promise<CommandOutput> {
    const abort = this.ctx.state.generationRequests.get(commandId);

    if (!abort) throw new CommandError("TEXT_GENERATION_CANCELLED", "generation cancelled", false);

    if (kind.value.finishCheckDeadlineMs === undefined) return this.run(kind.value, config, abort);

    if (abort.signal.aborted || Number(kind.value.finishCheckDeadlineMs) <= Date.now())
      throw new CommandError("FINISH_CHECK_EXPIRED", "Finish check expired", true);

    const key = /^finish-check\/([0-9a-f]{64})\/[0-9a-f]{64}$/u.exec(commandId)?.[1];

    if (!key) throw new CommandError("INVALID_FINISH_CHECK", "Missing finish check identity", true);

    const claimed = await this.ctx.state.options.runtime.runPromise(
      Journal.use((journal) => journal.claimFinishGeneration("finish-attempt/" + key)),
    );

    if (!claimed) throw new CommandError("FINISH_CHECK_INTERRUPTED", "Finish check outcome unavailable", false);
    const output = await this.run(kind.value, config, abort);

    if (abort.signal.aborted || Buffer.byteLength(output.generatedText ?? "") > 16_384)
      throw new CommandError(
        "FINISH_CHECK_UNAVAILABLE",
        "Finish check result unavailable",
        true,
        output.consumedUsages,
      );

    return output;
  }

  async run(
    input: GenerateText,
    config: AppliedConfig,
    abort: AbortController,
    timeoutMs = TEXT_GENERATION_TIMEOUT_MS,
  ): Promise<CommandOutput> {
    if (this.ctx.state.closing) throw new CommandError("SHUTTING_DOWN", "worker is shutting down", false);

    if (this.ctx.state.generations.size >= 4) throw new CommandError("BUSY", "text generation capacity reached", false);

    if (!input.prompt || input.prompt.length > 20_000)
      throw new CommandError("INVALID_PROMPT", "prompt must contain 1–20000 characters", true);

    const provider = generationProvider(input.provider);

    const profile = config.profiles.find(
      (p) => p.resolved?.id === (input.profileId || "native") && provider && usableBy(p.resolved, provider),
    )?.resolved;

    if (!provider || !profile || !usableBy(profile, provider) || !config[provider].enabled)
      throw new CommandError("PROVIDER_UNAVAILABLE", "text generation instance is unavailable", false);

    if (abort.signal.aborted) throw new CommandError("TEXT_GENERATION_CANCELLED", "generation cancelled", false);

    const completed = Promise.withResolvers<void>();
    this.ctx.state.generations.set(abort, completed.promise);
    const consumed = new Map<string, Usage>();

    try {
      const referenceImage = input.referenceImage && (await decodeReferenceImage(input.referenceImage));
      abort.signal.throwIfAborted();

      const runtime = profile.runtime ?? {};

      const sourceHome =
        instanceShadowHome(this.ctx.state.options.dataDir, provider, profile.id, runtime) ??
        join(this.ctx.state.options.dataDir, `${provider}-home`);

      const executable = runtime.executablePath || config[provider].executable;

      const claudeHome =
        provider === "claude"
          ? prepareClaudeHome({
              dataDir: this.ctx.state.options.dataDir,
              path: sourceHome,
              ownLogin: runtime.ownLogin ?? false,
              linkDeviceLogin: config.claude.linkDeviceLogin,
              deviceClaudeHome: runtime.homePath || this.ctx.state.deviceHomes.claude,
              protectedDeviceHome: this.ctx.state.deviceHomes.claude,
              ...(!runtime.homePath && { deviceSecureStorage: this.ctx.state.deviceHomes.claudeSecureStorage }),
            })
          : undefined;

      const catalog = this.ctx.state.catalog?.profiles.find(
        (p) => p.provider === input.provider && p.profileId === (input.profileId || "native"),
      );

      const model = input.model || catalog?.models?.find((m) => m.isDefault)?.id || "";
      const usageKey = `${input.provider}/${profile.id}`;

      const chosen = {
        ...input,
        referenceImage,
        model,
        onConsumedUsage: (usage: import("../providers/token-usage.ts").ConsumedUsage) => {
          consumed.set(usage.model || model, create(UsageSchema, usage));
        },
        onUsage: this.ctx.state.usageObservers.get(usageKey)?.report,
        usageSnapshot: this.ctx.state.usage.get(usageKey)?.snapshot,
      };

      const text = await Match.value(provider).pipe(
        Match.when("grok", () =>
          generateGrokText(
            chosen,
            {
              profile,
              executable,
              dataDir: this.ctx.state.options.dataDir,
              pricing: this.ctx.state.xaiPricing,
              linkDeviceLogin: config.grok.linkDeviceLogin,
              timeoutMs,
            },
            abort.signal,
          ),
        ),
        Match.when("claude", () =>
          generateClaudeText(
            chosen,
            {
              cwd: this.ctx.state.options.dataDir,
              ...claudeProfileOptions(profile, {
                ...process.env,
                CLAUDE_CONFIG_DIR: sourceHome,
                CLAUDE_SECURESTORAGE_CONFIG_DIR: claudeHome?.secureStorageDir ?? sourceHome,
              }),
              ...(executable && { pathToClaudeCodeExecutable: executable }),
              ...(runtime.claudeSettings && { settings: runtime.claudeSettings }),
            },
            abort.signal,
          ),
        ),
        Match.orElse(() => this.#runCodex(chosen, profile, config, sourceHome, executable, abort.signal)),
      );

      return { generatedText: text, consumedUsages: [...consumed.values()] };
    } catch (cause) {
      if (cause instanceof CommandError && cause.code === "INVALID_REFERENCE_IMAGE") throw cause;

      if (cause instanceof GrokTextImageError) throw new CommandError(cause.code, "Grok cannot use this image", true);

      if (provider === "codex") this.#logCodexFailure(cause, abort.signal);

      // Harness errors may contain an endpoint or auth env; do not forward them to logs or the gateway.
      throw new CommandError(
        abort.signal.aborted ? "TEXT_GENERATION_CANCELLED" : "TEXT_GENERATION_FAILED",
        `text generation failed or exceeded ${timeoutMs / 1000} seconds`,
        false,
        [...consumed.values()],
      );
    } finally {
      this.ctx.state.generations.delete(abort);
      completed.resolve();
    }
  }

  #runCodex(
    input: TextInput,
    profile: ResolvedProfile,
    config: AppliedConfig,
    sourceHome: string,
    executable: string | undefined,
    signal: AbortSignal,
  ) {
    const { state, ops } = this.ctx;

    return generateCodexText(
      input,
      {
        dataDir: state.options.dataDir,
        profile,
        pricing: state.pricing,
        clientVersion: state.options.clientVersion,
        onScratchCleanupFailure: (code) =>
          ops.log(`Codex text generation cleanup failed (stage=scratch_cleanup code=${code})`),
        loginHome: directCodexHome(profile, config.codex.linkDeviceLogin, state.deviceHomes.codex),
        launch: codexAppServerLaunch(
          [profile],
          process.env,
          executable,
          undefined,
          sourceHome,
          profile.env,
          profile.runtime.launchArgs,
        ),
      },
      signal,
    );
  }

  #logCodexFailure(cause: unknown, signal: AbortSignal) {
    if (cause instanceof CodexTextError) {
      const { stage, secondaryCleanup } = cause;
      const cleanup = secondaryCleanup.length ? ` secondary_cleanup=${secondaryCleanup.join(",")}` : "";

      if (stage !== "cancelled" || cleanup) this.ctx.ops.log(`Codex text generation failed (stage=${stage}${cleanup})`);
    } else if (!signal.aborted) this.ctx.ops.log("Codex text generation failed (stage=setup)");
  }
}

function generationProvider(provider: Provider) {
  return provider === Provider.CLAUDE
    ? "claude"
    : provider === Provider.CODEX
      ? "codex"
      : provider === Provider.GROK
        ? "grok"
        : undefined;
}
