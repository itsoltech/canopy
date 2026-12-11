import { join } from "node:path";
import { homedir } from "node:os";
import { create } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { Provider, ConfigAppliedSchema } from "@canopy/contracts";
import { Match } from "effect";
import { providerOf } from "@canopy/domain/harnesses";
import type { AppliedConfig, DeviceHomes } from "../config/remote.ts";
import { classifyInstanceCatalogs } from "../providers/model-metadata.ts";

import { acpHarness, CommandError, type ProfileModelsInit } from "./host-types.ts";
import type { HostContext } from "./host-context.ts";

export class HostCatalog {
  #run = 0;
  readonly #snapshots = new WeakMap<
    AppliedConfig,
    { fullRun: number; rows: Map<string, { run: number; row: ProfileModelsInit }> }
  >();

  constructor(readonly ctx: HostContext) {}
  /** Where instances live on this device (shadow homes, the device owner's logins). */
  homes(): DeviceHomes {
    const { claudeSecureStorage } = this.ctx.state.deviceHomes;

    return {
      dataDir: this.ctx.state.options.dataDir,
      claude: this.ctx.state.deviceHomes.claude,
      ...(claudeSecureStorage !== undefined && { claudeSecureStorage }),
      codex: this.ctx.state.deviceHomes.codex,
      grok: this.ctx.state.deviceHomes.grok ?? join(homedir(), ".grok"),
      ...(this.ctx.state.deviceHomes.grokAuthPath && { grokAuthPath: this.ctx.state.deviceHomes.grokAuthPath }),
      ...(this.ctx.state.deviceHomes.antigravity && { antigravity: this.ctx.state.deviceHomes.antigravity }),
      env: process.env,
    };
  }

  /**
   * The current configuration checked again (versions, availability, logins: ProbeProviders, a finished sign-in):
   * a new ConfigApplied for the same version, then the model catalog.
   */
  async probe(): Promise<void> {
    const received = this.ctx.state.received;

    if (!received) throw new CommandError("WORKER_NOT_CONFIGURED", "the worker has no configuration yet", false);
    const report = await this.ctx.ops.applyConfig(received);

    if (this.ctx.state.received !== received) return;
    this.ctx.ops.send({ case: "configApplied", value: create(ConfigAppliedSchema, report) });
  }

  /** Lists every provider + profile of the current config and sends the catalog (the newest run wins). */
  async publishCatalog(configVersion: bigint): Promise<void> {
    const config = this.ctx.state.config;

    if (config?.version !== configVersion) return;
    await this.listModels(Provider.UNSPECIFIED, "");

    const catalog = this.ctx.state.catalog;

    if (!catalog || config !== this.ctx.state.config) return;
    this.ctx.ops.send({ case: "modelCatalog", value: catalog });
    this.ctx.ops.log(
      `model catalog: ${catalog.profiles.map((p) => `${Provider[p.provider ?? 0]?.toLowerCase()}/${p.profileId} ${p.models?.length ?? 0}${p.detail ? " (incomplete)" : ""}`).join(", ")}`,
    );
  }

  /** Models of the enabled providers' usable profiles; a failing pair reports its problem instead. */
  async listModels(provider: Provider, profileId: string, refresh = false): Promise<ProfileModelsInit[]> {
    const config = this.ctx.state.config;

    if (!config) return [];
    const run = ++this.#run;
    const pairs: { provider: Provider; profile: string }[] = [];

    for (const status of config.profiles) {
      const resolved = status.resolved;

      if (!resolved || (profileId && resolved.id !== profileId)) continue;

      for (const name of resolved.providers) {
        const harness = providerOf(name);

        if (provider && provider !== harness) continue;

        const active = Match.value(name).pipe(
          Match.when("codex", () => this.ctx.state.codex.size > 0),
          Match.when("claude", () => this.ctx.state.claude.has(resolved.id)),
          Match.orElse((acp) => this.ctx.state.acp.has(`${acp}/${resolved.id}`)),
        );

        if (active) pairs.push({ provider: harness, profile: resolved.id });
      }
    }

    const lists = await Promise.all(
      pairs.map(async ({ provider: p, profile }): Promise<ProfileModelsInit> => {
        try {
          const acp = acpHarness(p);

          const listed: { models: ProfileModelsInit["models"]; detail?: string; supportsSteer?: boolean } = acp
            ? await this.ctx.ops.runAcp(`${acp}/${profile}`, (threads) => threads.listModels(profile))
            : p === Provider.CLAUDE
              ? await this.ctx.ops.runClaude((threads) => threads.listModels(profile), profile)
              : await this.ctx.ops.runCodex(
                  Provider.CODEX,
                  (threads) => threads.listModels(profile, refresh),
                  this.ctx.ops.codexGroupOf(profile),
                );

          return {
            provider: p,
            profileId: profile,
            models: listed.models ?? [],
            ...(listed.detail && { detail: listed.detail }),
            supportsSteer: acp ? Boolean(listed.supportsSteer) : true,
            listedAt: timestampNow(),
          };
        } catch (error) {
          const previous = this.#snapshots.get(config)?.rows.get(`${p}/${profile}`)?.row;
          const detail = error instanceof Error ? error.message : String(error);

          if (refresh && provider && profileId && !previous?.models?.length)
            throw new CommandError("MODEL_LIST_FAILED", detail, false);

          return {
            provider: p,
            profileId: profile,
            models: previous?.models ?? [],
            supportsSteer: previous?.supportsSteer ?? false,
            detail,
            listedAt: timestampNow(),
          };
        }
      }),
    );

    if (config !== this.ctx.state.config) {
      if (refresh)
        throw new CommandError(
          "CONFIG_CHANGED",
          "The worker configuration changed during model discovery. Refresh again.",
          false,
        );

      return [];
    }

    return this.#remember(config, provider, profileId, run, classifyInstanceCatalogs(lists));
  }

  /** A slow full listing can finish after a scoped refresh. Keep the newest read of each pair. */
  #remember(config: AppliedConfig, provider: Provider, profileId: string, run: number, lists: ProfileModelsInit[]) {
    let snapshot = this.#snapshots.get(config);

    if (!snapshot) {
      snapshot = { fullRun: 0, rows: new Map() };
      this.#snapshots.set(config, snapshot);
    }

    const { rows } = snapshot;
    const full = !provider && !profileId;
    const key = (p: ProfileModelsInit) => `${p.provider}/${p.profileId}`;

    if (full && run > snapshot.fullRun) {
      const listed = new Set(lists.map(key));

      for (const [id, entry] of rows) {
        if (entry.run < run && !listed.has(id)) rows.delete(id);
      }

      snapshot.fullRun = run;
    }

    const selected: ProfileModelsInit[] = [];

    for (const row of lists) {
      const id = key(row);
      const previous = rows.get(id);

      if (run >= (previous?.run ?? snapshot.fullRun)) {
        rows.set(id, { run, row });
        selected.push(row);
      } else if (previous) selected.push(previous.row);
    }

    const profiles = Array.from(rows.values(), ({ row }) => row);

    // Before the first full list, siblings are still unknown. Only complete snapshots may be replayed.
    if (snapshot.fullRun) this.ctx.state.catalog = { configVersion: config.version, profiles };

    return full ? profiles : selected;
  }
}
